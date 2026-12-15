#!/usr/bin/env python3
"""
PhotoBomb3D CLI

Converts a 4x3 Cross UV Net, 3x4 Cross UV Net, 6 individual faces, or
2:1 Equirectangular panorama into a print-ready PhotoBomb3D origami waterbomb JPEG/PNG
with optional crease guides, configurable seam bleed, and automated
forward-folding verification.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw

CUBE_HALF = 0.125


@dataclass(frozen=True)
class FacetSpec:
    name: str
    octant: int
    uvs: Tuple[Tuple[float, float], Tuple[float, float], Tuple[float, float]]
    p3: Tuple[Tuple[float, float, float], Tuple[float, float, float], Tuple[float, float, float]]
    cube_face: str
    visible: bool
    underlay: bool
    z_order: int


CUBE_FRAMES: Dict[str, Tuple[Tuple[float, float, float], Tuple[float, float, float], Tuple[float, float, float]]] = {
    "top": ((0.0, 1.0, 0.0), (1.0, 0.0, 0.0), (0.0, 0.0, -1.0)),
    "bottom": ((0.0, -1.0, 0.0), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0)),
    "front": ((0.0, 0.0, 1.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),
    "back": ((0.0, 0.0, -1.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),
    "left": ((-1.0, 0.0, 0.0), (0.0, 0.0, 1.0), (0.0, 1.0, 0.0)),
    "right": ((1.0, 0.0, 0.0), (0.0, 0.0, -1.0), (0.0, 1.0, 0.0)),
}


def _oct0_t5_position(uv: Tuple[float, float], role: str) -> Tuple[float, float, float]:
    """Exact t=5 inflated 3D vertex coordinates for Octant 0 (u in [0, 0.5], v in [0.5, 1])."""
    u, v = uv
    q = (round(u * 8), round(v * 8))
    if role == "top":
        return (u - 0.5, CUBE_HALF, 0.5 - v)
    if role == "left":
        return (-CUBE_HALF, u - 0.25, 0.5 - v)
    if role == "bottom":
        return (-u, -CUBE_HALF, 0.5 - v)

    lookup = {
        (0, 5): (0.0, -0.125, -0.125),
        (1, 5): (-0.125, -0.125, -0.125),
        (2, 5): (-0.125, 0.0, -0.125),
        (3, 5): (-0.125, 0.125, -0.125),
        (4, 5): (0.0, 0.125, -0.125),
        (0, 6): (0.0, 0.0, -0.125),
        (1, 6): (-0.125, 0.0, -0.125),
        (2, 6): (0.0, 0.0, -0.125),
        (3, 6): (-0.125, 0.0, -0.125),
        (4, 6): (0.0, 0.0, -0.125),
        (0, 7): (-0.125, 0.0, -0.125),
        (1, 7): (-0.125, 0.125, -0.125),
        (2, 7): (-0.125, 0.0, -0.125),
        (3, 7): (-0.125, -0.125, -0.125),
        (4, 7): (0.0, -0.125, -0.125),
        (0, 8): (0.0, 0.0, -0.125),
        (1, 8): (-0.125, 0.0, -0.125),
        (2, 8): (0.0, 0.0, -0.125),
        (3, 8): (-0.125, 0.0, -0.125),
        (4, 8): (0.0, 0.0, -0.125),
    }
    return lookup[q]


def build_t5_facets() -> List[FacetSpec]:
    def p(ix: int, iy: int) -> Tuple[float, float]:
        return (ix / 8.0, iy / 8.0)

    oct0_defs = [
        ("Top_LT", (p(3, 4), p(4, 4), p(3, 5)), "top", "top", True, False, 7),
        ("Top_T", (p(4, 4), p(4, 5), p(3, 5)), "top", "top", True, False, 7),
        ("Left_1", (p(1, 4), p(3, 4), p(3, 5)), "left", "left", True, False, 7),
        ("Left_2", (p(1, 4), p(3, 5), p(1, 5)), "left", "left", True, False, 7),
        ("Bottom_1", (p(0, 4), p(1, 4), p(1, 5)), "bottom", "bottom", True, False, 7),
        ("Bottom_2", (p(0, 4), p(1, 5), p(0, 5)), "bottom", "bottom", True, False, 7),
        ("Side_Bot", (p(0, 5), p(1, 5), p(0, 6)), "side_flap", "back", True, False, 7),
        ("Side_Flap", (p(1, 5), p(3, 5), p(2, 6)), "side_flap", "back", True, False, 7),
        ("Side_Center_Top", (p(3, 5), p(4, 5), p(4, 6)), "side_center", "back", True, False, 1),
        ("Side_Center_Hidden2", (p(3, 5), p(4, 6), p(3, 6)), "side_hidden", "back", False, True, 1),
        ("Side_Center_Hidden3", (p(3, 6), p(4, 6), p(4, 7)), "side_hidden", "back", False, True, 1),
        ("Side_Center_Hidden4", (p(3, 6), p(4, 7), p(3, 7)), "side_hidden", "back", False, True, 1),
        ("Tucked_Corner", (p(1, 7), p(1, 8), p(2, 8)), "tucked_corner", "back", False, True, 5),
    ]

    facets: List[FacetSpec] = []
    for octant in (0, 1, 2, 3):
        for name, uvs0, role, face0, vis, under, zord in oct0_defs:
            p3_0 = [_oct0_t5_position(uv, role) for uv in uvs0]
            uvs_m = []
            p3_m = []
            for uv, pt in zip(uvs0, p3_0):
                mu = 1.0 - uv[0] if octant in (1, 3) else uv[0]
                mv = 1.0 - uv[1] if octant in (2, 3) else uv[1]
                mx = -pt[0] if octant in (1, 3) else pt[0]
                mz = -pt[2] if octant in (2, 3) else pt[2]
                uvs_m.append((mu, mv))
                p3_m.append((mx, pt[1], mz))

            face = face0
            if octant in (1, 3):
                if face == "left":
                    face = "right"
                elif face == "right":
                    face = "left"
            if octant in (2, 3):
                if face == "back":
                    face = "front"
                elif face == "front":
                    face = "back"

            facets.append(
                FacetSpec(
                    name=f"O{octant}_{name}",
                    octant=octant,
                    uvs=(uvs_m[0], uvs_m[1], uvs_m[2]),
                    p3=(p3_m[0], p3_m[1], p3_m[2]),
                    cube_face=face,
                    visible=vis,
                    underlay=under,
                    z_order=zord,
                )
            )
    return facets


def extract_cross_net_faces(img: Image.Image, layout: str = "4x3", inset_px: int = 1) -> Dict[str, np.ndarray]:
    """Extracts the 6 square faces from a 4x3 or 3x4 Cross UV Net as float32 RGB arrays [H, W, 3]."""
    arr = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = arr.shape

    if layout == "auto":
        layout = "4x3" if w >= h else "3x4"

    if layout == "4x3":
        cw, ch = w / 4.0, h / 3.0
        boxes = {
            "top": (1, 0, 0),
            "left": (0, 1, 0),
            "front": (1, 1, 0),
            "right": (2, 1, 0),
            "back": (3, 1, 0),
            "bottom": (1, 2, 0),
        }
    else:
        cw, ch = w / 3.0, h / 4.0
        boxes = {
            "top": (1, 0, 0),
            "left": (0, 1, 0),
            "front": (1, 1, 0),
            "right": (2, 1, 0),
            "bottom": (1, 2, 0),
            "back": (1, 3, 180),
        }

    faces: Dict[str, np.ndarray] = {}
    for face_id, (cx, cy, rot_deg) in boxes.items():
        x0 = int(round(cx * cw)) + inset_px
        y0 = int(round(cy * ch)) + inset_px
        x1 = int(round((cx + 1) * cw)) - inset_px
        y1 = int(round((cy + 1) * ch)) - inset_px
        crop = arr[y0:y1, x0:x1]
        if rot_deg == 180:
            crop = crop[::-1, ::-1]
        faces[face_id] = crop
    return faces


def sample_bilinear_vec(tex: np.ndarray, u: np.ndarray, v: np.ndarray, wrap_u: bool = False) -> np.ndarray:
    """Vectorized bilinear sampling (pixel-center convention: u*w - 0.5)."""
    h, w, _ = tex.shape
    if wrap_u:
        gx = np.mod(u, 1.0) * w - 0.5
        x0 = np.floor(gx).astype(np.int32)
        tx = (gx - x0)[..., None]
        x0 = np.mod(x0, w)
        x1 = np.mod(x0 + 1, w)
    else:
        gx = np.clip(u, 0.0, 1.0) * w - 0.5
        x0 = np.floor(gx).astype(np.int32)
        tx = np.clip(gx - x0, 0.0, 1.0)[..., None]
        x0 = np.clip(x0, 0, w - 1)
        x1 = np.clip(x0 + 1, 0, w - 1)

    gy = (1.0 - np.clip(v, 0.0, 1.0)) * h - 0.5
    y0 = np.floor(gy).astype(np.int32)
    ty = np.clip(gy - y0, 0.0, 1.0)[..., None]
    y0 = np.clip(y0, 0, h - 1)
    y1 = np.clip(y0 + 1, 0, h - 1)

    c00 = tex[y0, x0]
    c10 = tex[y0, x1]
    c01 = tex[y1, x0]
    c11 = tex[y1, x1]
    return (
        c00 * (1.0 - tx) * (1.0 - ty)
        + c10 * tx * (1.0 - ty)
        + c01 * (1.0 - tx) * ty
        + c11 * tx * ty
    )


def sample_bicubic_vec(tex: np.ndarray, u: np.ndarray, v: np.ndarray, wrap_u: bool = False) -> np.ndarray:
    """Vectorized Catmull-Rom bicubic sampling (pixel-center convention: u*w - 0.5)."""
    h, w, _ = tex.shape
    gx = (np.mod(u, 1.0) if wrap_u else np.clip(u, 0.0, 1.0)) * w - 0.5
    gy = (1.0 - np.clip(v, 0.0, 1.0)) * h - 0.5

    ix = np.floor(gx).astype(np.int32)
    iy = np.floor(gy).astype(np.int32)
    fx = gx - ix
    fy = gy - iy

    def weight(t: np.ndarray) -> np.ndarray:
        a = -0.5
        x = np.abs(t)
        w1 = ((a + 2.0) * x - (a + 3.0)) * x * x + 1.0
        w2 = ((a * x - 5.0 * a) * x + 8.0 * a) * x - 4.0 * a
        return np.where(x <= 1.0, w1, np.where(x < 2.0, w2, 0.0))

    acc = np.zeros(u.shape + (3,), dtype=np.float32)
    for m in (-1, 0, 1, 2):
        wy = weight(m - fy)
        py = np.clip(iy + m, 0, h - 1)
        for n in (-1, 0, 1, 2):
            wx = weight(n - fx)
            w_mn = (wx * wy)[..., None]
            px = np.mod(ix + n, w) if wrap_u else np.clip(ix + n, 0, w - 1)
            acc += tex[py, px] * w_mn
    return np.clip(acc, 0.0, 255.0)


def rotate_for_blowhole(pts: np.ndarray, blowhole: str) -> np.ndarray:
    x, y, z = pts[..., 0], pts[..., 1], pts[..., 2]
    if blowhole == "bottom":
        return pts
    if blowhole == "top":
        return np.stack([x, -y, -z], axis=-1)
    if blowhole == "front":
        return np.stack([x, z, -y], axis=-1)
    if blowhole == "back":
        return np.stack([x, -z, y], axis=-1)
    if blowhole == "left":
        return np.stack([y, -x, z], axis=-1)
    if blowhole == "right":
        return np.stack([-y, x, z], axis=-1)
    raise ValueError(f"Unknown blowhole face: {blowhole}")


def dilate_bleed(rgb: np.ndarray, active_mask: np.ndarray, bleed_px: int) -> np.ndarray:
    """Fast vectorized 8-connected bleed dilation into hidden/tucked paper regions."""
    if bleed_px <= 0:
        return rgb
    out = rgb.copy()
    filled = active_mask.copy()
    for _ in range(bleed_px):
        # Pad by 1 pixel and propagate nearest neighbor values into unfilled pixels
        padded_rgb = np.pad(out, ((1, 1), (1, 1), (0, 0)), mode="edge")
        padded_mask = np.pad(filled, ((1, 1), (1, 1)), mode="constant", constant_values=False)
        h, w = filled.shape
        cand_rgb = out.copy()
        cand_mask = np.zeros_like(filled)
        # Cardinal directions first, then diagonals so Euclidean priority approximates cleanly
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            nbr_mask = padded_mask[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w]
            take = (~filled) & (~cand_mask) & nbr_mask
            if np.any(take):
                cand_rgb[take] = padded_rgb[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w][take]
                cand_mask |= take
        if not np.any(cand_mask):
            break
        out[cand_mask] = cand_rgb[cand_mask]
        filled |= cand_mask
    return out


def bake_waterbomb(
    faces: Optional[Dict[str, np.ndarray]] = None,
    panorama: Optional[np.ndarray] = None,
    resolution: int = 2400,
    sheet_mm: float = 200.0,
    bleed_mm: float = 2.5,
    supersample: int = 2,
    blowhole_face: str = "bottom",
    underlays: bool = True,
) -> Tuple[np.ndarray, np.ndarray]:
    facets = build_t5_facets()
    out = np.full((resolution, resolution, 3), 255.0, dtype=np.float32)
    vis_mask = np.zeros((resolution, resolution), dtype=bool)
    under_mask = np.zeros((resolution, resolution), dtype=bool)
    bleed_px = max(0, int(round((bleed_mm / sheet_mm) * resolution)))

    # Map physical cube face -> target cube face name & tangent frame after blowhole rotation
    def sample_points_on_face(pts3: np.ndarray, phys_face: str) -> np.ndarray:
        if panorama is not None:
            norms = np.linalg.norm(pts3, axis=-1, keepdims=True)
            d = pts3 / np.maximum(norms, 1e-12)
            lat = np.arcsin(np.clip(d[..., 1], -1.0, 1.0))
            lon = np.arctan2(d[..., 0], d[..., 2])
            u = lon / (2.0 * np.pi) + 0.5
            v = lat / np.pi + 0.5
            return sample_bicubic_vec(panorama, u, v, wrap_u=True)

        assert faces is not None
        phys_normal = np.array(CUBE_FRAMES[phys_face][0], dtype=np.float32)
        rot_pts = rotate_for_blowhole(pts3, blowhole_face)
        rot_norm = rotate_for_blowhole(phys_normal, blowhole_face)

        # Find target face whose normal matches rot_norm
        best_face = "front"
        best_dot = -2.0
        for fid, (fn, _, _) in CUBE_FRAMES.items():
            d = float(np.dot(rot_norm, fn))
            if d > best_dot:
                best_dot = d
                best_face = fid

        _, tu, tv = CUBE_FRAMES[best_face]
        tu_v = np.array(tu, dtype=np.float32)
        tv_v = np.array(tv, dtype=np.float32)
        fu = (np.einsum("...i,i->...", rot_pts, tu_v) / CUBE_HALF + 1.0) * 0.5
        fv = (np.einsum("...i,i->...", rot_pts, tv_v) / CUBE_HALF + 1.0) * 0.5
        return sample_bicubic_vec(faces[best_face], fu, fv, wrap_u=False)

    def bake_subset(subset: List[FacetSpec], is_primary: bool) -> None:
        inv_ss = 1.0 / supersample
        for f in subset:
            (u0, v0), (u1, v1), (u2, v2) = f.uvs
            p0, p1, p2 = np.array(f.p3[0]), np.array(f.p3[1]), np.array(f.p3[2])

            c0 = max(0, int(np.floor(min(u0, u1, u2) * resolution)) - 1)
            c1 = min(resolution - 1, int(np.ceil(max(u0, u1, u2) * resolution)) + 1)
            r0 = max(0, int(np.floor((1.0 - max(v0, v1, v2)) * resolution)) - 1)
            r1 = min(resolution - 1, int(np.ceil((1.0 - min(v0, v1, v2)) * resolution)) + 1)

            rows = np.arange(r0, r1 + 1, dtype=np.float32)
            cols = np.arange(c0, c1 + 1, dtype=np.float32)
            gg_col, gg_row = np.meshgrid(cols, rows)

            # Barycentric basis
            v0x, v0y = u2 - u0, v2 - v0
            v1x, v1y = u1 - u0, v1 - v0
            d00 = v0x * v0x + v0y * v0y
            d01 = v0x * v1x + v0y * v1y
            d11 = v1x * v1x + v1y * v1y
            inv_denom = 1.0 / (d00 * d11 - d01 * d01)

            acc_rgb = np.zeros(gg_col.shape + (3,), dtype=np.float32)
            hit_cnt = np.zeros(gg_col.shape, dtype=np.float32)

            for sy in range(supersample):
                v_grid = 1.0 - (gg_row + (sy + 0.5) * inv_ss) / resolution
                for sx in range(supersample):
                    u_grid = (gg_col + (sx + 0.5) * inv_ss) / resolution
                    v2x = u_grid - u0
                    v2y = v_grid - v0
                    d20 = v2x * v0x + v2y * v0y
                    d21 = v2x * v1x + v2y * v1y
                    w2 = (d11 * d20 - d01 * d21) * inv_denom
                    w1 = (d00 * d21 - d01 * d20) * inv_denom
                    w0 = 1.0 - w1 - w2

                    inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
                    if not is_primary:
                        inside &= ~vis_mask[r0 : r1 + 1, c0 : c1 + 1]
                    if not np.any(inside):
                        continue

                    pts = (
                        w0[inside, None] * p0[None, :]
                        + w1[inside, None] * p1[None, :]
                        + w2[inside, None] * p2[None, :]
                    )
                    sampled = sample_points_on_face(pts, f.cube_face)
                    acc_rgb[inside] += sampled
                    hit_cnt[inside] += 1.0

            valid = hit_cnt > 0
            if np.any(valid):
                sub_out = out[r0 : r1 + 1, c0 : c1 + 1]
                sub_out[valid] = acc_rgb[valid] / hit_cnt[valid, None]
                if is_primary:
                    vis_mask[r0 : r1 + 1, c0 : c1 + 1][valid] = True
                else:
                    under_mask[r0 : r1 + 1, c0 : c1 + 1][valid] = True

    if underlays:
        bake_subset([f for f in facets if not f.visible and f.underlay], is_primary=False)
    bake_subset([f for f in facets if f.visible], is_primary=True)

    active = vis_mask | under_mask
    if bleed_px > 0:
        out = dilate_bleed(out, active, bleed_px)

    return np.clip(np.round(out), 0, 255).astype(np.uint8), vis_mask


def draw_dashed_line(
    draw: ImageDraw.ImageDraw,
    p0: Tuple[float, float],
    p1: Tuple[float, float],
    color: Tuple[int, int, int, int],
    width: int,
    pattern: List[float],
) -> None:
    dx = p1[0] - p0[0]
    dy = p1[1] - p0[1]
    length = float(np.hypot(dx, dy))
    if length < 1e-3:
        return
    ux, uy = dx / length, dy / length
    pos = 0.0
    idx = 0
    draw_on = True
    while pos < length:
        seg = pattern[idx % len(pattern)]
        nxt = min(length, pos + seg)
        if draw_on:
            draw.line(
                [(p0[0] + ux * pos, p0[1] + uy * pos), (p0[0] + ux * nxt, p0[1] + uy * nxt)],
                fill=color,
                width=width,
            )
        pos = nxt
        draw_on = not draw_on
        idx += 1


def overlay_crease_guides(img: Image.Image, style: str, opacity: float = 0.75) -> Image.Image:
    if style == "none":
        return img
    s = img.width
    overlay = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    alpha = max(0, min(255, int(round(opacity * 255))))
    w_thin = max(1, round(s / 800))
    w_med = max(2, round(s / 550))

    def pt(u: float, v: float) -> Tuple[float, float]:
        return (u * (s - 1), (1.0 - v) * (s - 1))

    # Outer border
    draw.rectangle([0, 0, s - 1, s - 1], outline=(20, 20, 24, 255), width=max(2, round(s / 450)))

    if style == "ticks":
        tick_len = s * 0.025
        for frac in (0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875):
            draw.line([pt(frac, 1.0), (frac * (s - 1), tick_len)], fill=(20, 20, 24, alpha), width=w_med)
            draw.line([pt(frac, 0.0), (frac * (s - 1), s - 1 - tick_len)], fill=(20, 20, 24, alpha), width=w_med)
            draw.line([pt(0.0, frac), (tick_len, (1 - frac) * (s - 1))], fill=(20, 20, 24, alpha), width=w_med)
            draw.line([pt(1.0, frac), (s - 1 - tick_len, (1 - frac) * (s - 1))], fill=(20, 20, 24, alpha), width=w_med)
        return Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")

    # Subtle or full crease taxonomy
    col_diag = (210, 75, 20, alpha) if style == "full" else (40, 40, 45, alpha)
    col_fold = (225, 95, 25, alpha) if style == "full" else (55, 55, 65, alpha)

    # Solid diagonals + horizontal midline
    draw.line([pt(0, 0), pt(1, 1)], fill=col_diag, width=w_med)
    draw.line([pt(0, 1), pt(1, 0)], fill=col_diag, width=w_med)
    draw_dashed_line(draw, pt(0, 0.5), pt(1, 0.5), col_diag, w_thin, [s * 0.014, s * 0.01])

    # Long-dashed diamond folds
    long_dash = [s * 0.022, s * 0.014]
    for a, b in [
        ((0.5, 1.0), (0.25, 0.75)),
        ((0.5, 1.0), (0.75, 0.75)),
        ((0.0, 0.5), (0.25, 0.75)),
        ((1.0, 0.5), (0.75, 0.75)),
        ((0.5, 0.0), (0.25, 0.25)),
        ((0.5, 0.0), (0.75, 0.25)),
        ((0.0, 0.5), (0.25, 0.25)),
        ((1.0, 0.5), (0.75, 0.25)),
    ]:
        draw_dashed_line(draw, pt(*a), pt(*b), col_fold, w_med, long_dash)

    # Dot-dashed pocket folds
    dot_dash = [s * 0.018, s * 0.008, s * 0.004, s * 0.008]
    for a, b in [
        ((0.125, 0.625), (0.125, 0.875)),
        ((0.875, 0.625), (0.875, 0.875)),
        ((0.125, 0.375), (0.125, 0.125)),
        ((0.875, 0.375), (0.875, 0.125)),
    ]:
        draw_dashed_line(draw, pt(*a), pt(*b), col_fold, w_med, dot_dash)

    # Dotted tuck folds
    dot = [s * 0.004, s * 0.008]
    for a, b in [
        ((0.0, 0.875), (0.25, 0.875)),
        ((0.75, 0.875), (1.0, 0.875)),
        ((0.0, 0.125), (0.25, 0.125)),
        ((0.75, 0.125), (1.0, 0.125)),
    ]:
        draw_dashed_line(draw, pt(*a), pt(*b), col_fold, w_med, dot)

    if style == "subtle":
        # Subtle cube edge fold hints
        for a, b in [
            ((0.375, 0.375), (0.625, 0.375)),
            ((0.375, 0.625), (0.625, 0.625)),
            ((0.375, 0.375), (0.375, 0.625)),
            ((0.625, 0.375), (0.625, 0.625)),
        ]:
            draw_dashed_line(draw, pt(*a), pt(*b), (255, 255, 255, max(30, alpha // 2)), w_thin, dot)

    return Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")


def forward_verify_sheet(sheet_rgb: np.ndarray, face_size: int = 256) -> Dict[str, np.ndarray]:
    """Folds the generated flat-sheet image back to t=5 cube faces using the forward model."""
    facets = build_t5_facets()
    sheet_f = sheet_rgb.astype(np.float32)

    by_face: Dict[str, List[FacetSpec]] = {f: [] for f in CUBE_FRAMES}
    for fac in facets:
        if fac.visible:
            by_face[fac.cube_face].append(fac)
    for lst in by_face.values():
        lst.sort(key=lambda f: f.z_order, reverse=True)

    rendered: Dict[str, np.ndarray] = {}
    ys = np.arange(face_size, dtype=np.float32)
    xs = np.arange(face_size, dtype=np.float32)
    col_g, row_g = np.meshgrid(xs, ys)
    fu = (col_g + 0.5) / face_size
    fv = 1.0 - (row_g + 0.5) / face_size

    for face_id, (fn, tu, tv) in CUBE_FRAMES.items():
        face_img = np.full((face_size, face_size, 3), 255.0, dtype=np.float32)
        filled = np.zeros((face_size, face_size), dtype=bool)
        tu_v = np.array(tu, dtype=np.float32)
        tv_v = np.array(tv, dtype=np.float32)

        for fac in by_face[face_id]:
            p0, p1, p2 = np.array(fac.p3[0]), np.array(fac.p3[1]), np.array(fac.p3[2])
            fuv0 = ((np.dot(p0, tu_v) / CUBE_HALF + 1) * 0.5, (np.dot(p0, tv_v) / CUBE_HALF + 1) * 0.5)
            fuv1 = ((np.dot(p1, tu_v) / CUBE_HALF + 1) * 0.5, (np.dot(p1, tv_v) / CUBE_HALF + 1) * 0.5)
            fuv2 = ((np.dot(p2, tu_v) / CUBE_HALF + 1) * 0.5, (np.dot(p2, tv_v) / CUBE_HALF + 1) * 0.5)

            v0x, v0y = fuv2[0] - fuv0[0], fuv2[1] - fuv0[1]
            v1x, v1y = fuv1[0] - fuv0[0], fuv1[1] - fuv0[1]
            d00 = v0x * v0x + v0y * v0y
            d01 = v0x * v1x + v0y * v1y
            d11 = v1x * v1x + v1y * v1y
            inv_denom = 1.0 / (d00 * d11 - d01 * d01)

            v2x = fu - fuv0[0]
            v2y = fv - fuv0[1]
            d20 = v2x * v0x + v2y * v0y
            d21 = v2x * v1x + v2y * v1y
            w2 = (d11 * d20 - d01 * d21) * inv_denom
            w1 = (d00 * d21 - d01 * d20) * inv_denom
            w0 = 1.0 - w1 - w2

            inside = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5) & (~filled)
            if not np.any(inside):
                continue

            su = w0[inside] * fac.uvs[0][0] + w1[inside] * fac.uvs[1][0] + w2[inside] * fac.uvs[2][0]
            sv = w0[inside] * fac.uvs[0][1] + w1[inside] * fac.uvs[1][1] + w2[inside] * fac.uvs[2][1]
            face_img[inside] = sample_bilinear_vec(sheet_f, su, sv)
            filled[inside] = True

        rendered[face_id] = np.clip(np.round(face_img), 0, 255).astype(np.uint8)
    return rendered


def render_3d_cube_preview(faces: Dict[str, np.ndarray], size: int = 720) -> Image.Image:
    """Renders two crisp isometric 3D views (front-left-top & back-right-top) of the folded cube."""
    canvas = np.full((size, size * 2, 3), 24, dtype=np.uint8)

    def render_view(cx: int, cy: int, scale: float, yaw_deg: float, pitch_deg: float) -> None:
        yr = np.deg2rad(yaw_deg)
        pr = np.deg2rad(pitch_deg)
        Ry = np.array([[np.cos(yr), 0, np.sin(yr)], [0, 1, 0], [-np.sin(yr), 0, np.cos(yr)]])
        Rx = np.array([[1, 0, 0], [0, np.cos(pr), -np.sin(pr)], [0, np.sin(pr), np.cos(pr)]])
        R = Rx @ Ry
        light = np.array([0.35, 0.72, 0.60])
        light = light / np.linalg.norm(light)

        # Ray-intersect each visible cube face via screen-space bounding quad
        for face_id, (fn, tu, tv) in CUBE_FRAMES.items():
            n_rot = R @ np.array(fn)
            if n_rot[2] <= 0.02:  # Backface cull (view looks from +Z)
                continue
            shade = 0.62 + 0.38 * max(0.0, float(np.dot(n_rot, light)))
            tex = faces[face_id].astype(np.float32)

            tu_r = R @ np.array(tu)
            tv_r = R @ np.array(tv)
            center_r = n_rot * CUBE_HALF

            # Bounding box in screen pixels
            corners = []
            for su in (-CUBE_HALF, CUBE_HALF):
                for sv in (-CUBE_HALF, CUBE_HALF):
                    p = center_r + tu_r * su + tv_r * sv
                    corners.append((cx + p[0] * scale, cy - p[1] * scale))
            xs = [c[0] for c in corners]
            ys = [c[1] for c in corners]
            x0, x1 = max(0, int(np.floor(min(xs)))), min(size * 2 - 1, int(np.ceil(max(xs))))
            y0, y1 = max(0, int(np.floor(min(ys)))), min(size - 1, int(np.ceil(max(ys))))

            gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            px = (gx - cx) / scale
            py = -(gy - cy) / scale
            # Solve plane intersection: n_rot . (px, py, pz) = CUBE_HALF
            pz = (CUBE_HALF - n_rot[0] * px - n_rot[1] * py) / n_rot[2]
            rel_x = px - center_r[0]
            rel_y = py - center_r[1]
            rel_z = pz - center_r[2]
            u = ((rel_x * tu_r[0] + rel_y * tu_r[1] + rel_z * tu_r[2]) / CUBE_HALF + 1.0) * 0.5
            v = ((rel_x * tv_r[0] + rel_y * tv_r[1] + rel_z * tv_r[2]) / CUBE_HALF + 1.0) * 0.5

            mask = (u >= 0.0) & (u <= 1.0) & (v >= 0.0) & (v <= 1.0)
            if not np.any(mask):
                continue
            sampled = sample_bilinear_vec(tex, u[mask], v[mask]) * shade
            sub = canvas[y0 : y1 + 1, x0 : x1 + 1]
            sub[mask] = np.clip(np.round(sampled), 0, 255).astype(np.uint8)

    render_view(size // 2, size // 2, scale=size * 2.25, yaw_deg=-34, pitch_deg=24)
    render_view(size + size // 2, size // 2, scale=size * 2.25, yaw_deg=142, pitch_deg=22)
    return Image.fromarray(canvas)


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert cube net or panorama into a verified origami waterbomb image.")
    parser.add_argument("input", type=Path, help="Input 4x3 or 3x4 cross net, or 2:1 equirectangular image")
    parser.add_argument("-o", "--output", type=Path, required=True, help="Output JPEG/PNG waterbomb sheet path")
    parser.add_argument("--mode", choices=["auto", "4x3", "3x4", "equirectangular"], default="auto")
    parser.add_argument("--resolution", type=int, default=2400, help="Output square resolution in pixels (default 2400)")
    parser.add_argument("--sheet-mm", type=float, default=203.2, help="Physical printed square size L in mm (default 203.2 = 8 in)")
    parser.add_argument("--bleed-mm", type=float, default=2.5, help="Seam/pocket bleed width in mm (default 2.5)")
    parser.add_argument("--supersample", type=int, choices=[1, 2, 3], default=2, help="SSAA factor per axis (default 2)")
    parser.add_argument("--blowhole", choices=["bottom", "top", "front", "back", "left", "right"], default="bottom")
    parser.add_argument("--creases", choices=["none", "ticks", "subtle", "full"], default="none")
    parser.add_argument("--crease-opacity", type=float, default=0.75)
    parser.add_argument("--quality", type=int, default=96, help="JPEG quality 1..100 (default 96)")
    parser.add_argument("--verify-net", type=Path, default=None, help="Optional output path for forward-folded 4x3 net check")
    parser.add_argument("--verify-3d", type=Path, default=None, help="Optional output path for 3D dual-view cube preview")
    args = parser.parse_args()

    src_img = Image.open(args.input).convert("RGB")
    if args.mode == "equirectangular":
        pano = np.asarray(src_img, dtype=np.float32)
        sheet_arr, _ = bake_waterbomb(
            panorama=pano,
            resolution=args.resolution,
            sheet_mm=args.sheet_mm,
            bleed_mm=args.bleed_mm,
            supersample=args.supersample,
        )
        gt_faces = None
    else:
        faces = extract_cross_net_faces(src_img, layout=args.mode, inset_px=1)
        sheet_arr, _ = bake_waterbomb(
            faces=faces,
            resolution=args.resolution,
            sheet_mm=args.sheet_mm,
            bleed_mm=args.bleed_mm,
            supersample=args.supersample,
            blowhole_face=args.blowhole,
        )
        gt_faces = {k: np.clip(np.round(v), 0, 255).astype(np.uint8) for k, v in faces.items()}

    out_img = overlay_crease_guides(Image.fromarray(sheet_arr), args.creases, args.crease_opacity)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.suffix.lower() in (".jpg", ".jpeg"):
        out_img.save(args.output, quality=args.quality, subsampling=0)
    else:
        out_img.save(args.output)
    print(f"Saved waterbomb sheet ({args.resolution}x{args.resolution}) -> {args.output}")

    if args.verify_net or args.verify_3d:
        folded = forward_verify_sheet(sheet_arr, face_size=320)
        if args.verify_net:
            n = 320
            net = Image.new("RGB", (4 * n, 3 * n), (24, 24, 28))
            net.paste(Image.fromarray(folded["top"]), (n, 0))
            net.paste(Image.fromarray(folded["left"]), (0, n))
            net.paste(Image.fromarray(folded["front"]), (n, n))
            net.paste(Image.fromarray(folded["right"]), (2 * n, n))
            net.paste(Image.fromarray(folded["back"]), (3 * n, n))
            net.paste(Image.fromarray(folded["bottom"]), (n, 2 * n))
            args.verify_net.parent.mkdir(parents=True, exist_ok=True)
            net.save(args.verify_net)
            print(f"Saved forward-folded 6-face verification net -> {args.verify_net}")
        if args.verify_3d:
            preview = render_3d_cube_preview(folded, size=640)
            args.verify_3d.parent.mkdir(parents=True, exist_ok=True)
            preview.save(args.verify_3d)
            print(f"Saved 3D folded verification preview -> {args.verify_3d}")

        if gt_faces is not None and args.blowhole == "bottom":
            rmses = []
            for fid in ("top", "bottom", "front", "back", "left", "right"):
                gt = np.asarray(Image.fromarray(gt_faces[fid]).resize((320, 320), Image.Resampling.BICUBIC), dtype=np.float32)
                sim = folded[fid].astype(np.float32)
                rmse = float(np.sqrt(np.mean((gt - sim) ** 2)))
                rmses.append((fid, rmse))
            print("Forward-fold vs ground-truth RMSE per face:", ", ".join(f"{k}={v:.2f}" for k, v in rmses))


if __name__ == "__main__":
    main()
