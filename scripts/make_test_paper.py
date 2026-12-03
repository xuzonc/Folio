#!/usr/bin/env python3
"""Generate a realistic multi-page academic PDF fixture with embedded figures, table, and references."""
from pathlib import Path
import zlib
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "tests/fixtures/academic-paper-fixture.pdf"


def make_figure_rgb(title: str, bg=(244, 248, 247), accent=(15, 118, 110)):
    w, h = 480, 260
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    d.rectangle([10, 10, w - 11, h - 11], outline=(180, 195, 190), width=2)
    # Draw bars & scatter curves simulating a real scientific plot
    for i, val in enumerate([70, 130, 185, 150, 210, 165]):
        x0 = 45 + i * 66
        d.rectangle([x0, h - 35 - val, x0 + 38, h - 35], fill=accent if i % 2 == 0 else (56, 130, 120))
    d.line([30, h - 35, w - 25, h - 35], fill=(60, 70, 68), width=2)
    d.line([30, 28, 30, h - 35], fill=(60, 70, 68), width=2)
    d.text((42, 22), title, fill=(20, 40, 36))
    return img


def esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def wrap_lines(text: str, max_chars: int = 86):
    words = text.split(" ")
    lines, cur = [], ""
    for w in words:
        if len(cur) + len(w) + 1 > max_chars:
            lines.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur:
        lines.append(cur)
    return lines


def build_pdf():
    fig1 = make_figure_rgb("Panel A: Expression Profile   Panel B: Cell Clustering")
    fig2 = make_figure_rgb("Panel A: Trajectory Inference   Panel B: Pathway Enrichment", accent=(37, 99, 235))

    p1 = (
        "Single-cell transcriptomic profiling has transformed our understanding of cellular heterogeneity across "
        "complex tissues and disease microenvironments. In particular, longitudinal sampling strategies enable "
        "researchers to track dynamic transcriptional states before and after perturbation, as illustrated in "
        "Figure 1A and summarized in Table 1."
    )
    p2 = (
        "To systematically evaluate batch effects and cell-type composition, we harmonized more than forty "
        "thousand high-quality nuclei from matched experimental cohorts. Dimensionality reduction revealed "
        "distinct epithelial, stromal, and immune compartments whose relative proportions shifted markedly "
        "following chronic stress exposure (Figure 1B)."
    )
    p3 = (
        "Further differential expression analysis identified conserved transcriptional regulators linked to "
        "metabolic reprogramming and cytokine signaling. Notably, myeloid subclusters exhibited pronounced "
        "upregulation of interferon-stimulated genes alongside coordinated remodeling of extracellular matrix "
        "receptors across multiple replicate samples."
    )
    p4 = (
        "Next, we reconstructed pseudotemporal trajectories to characterize lineage transitions within the "
        "tumor microenvironment. As shown in Figure 2, progenitor-like populations bifurcated into two "
        "transcriptionally stable fates characterized by distinct chromatin accessibility signatures and "
        "divergent ligand-receptor communication networks."
    )
    p5 = (
        "Cross-validation against independent clinical cohorts confirmed that the derived gene signature "
        "stratifies patient survival outcomes robustly after adjusting for age, stage, and treatment history. "
        "These findings underscore the translational value of integrating spatial context with single-cell "
        "transcriptomics when dissecting stress-induced tissue remodeling."
    )
    p6 = (
        "Collectively, our results establish a quantitative framework linking neuroendocrine signaling to "
        "localized immune suppression. Future studies combining Perturb-seq perturbations with longitudinal "
        "imaging will clarify causal regulatory hierarchies and nominate actionable therapeutic targets."
    )

    def text_block(cmds, x, y, lines, size=10.5, leading=14.5, font="/F1"):
        for line in lines:
            cmds.append(f"BT {font} {size} Tf {x} {y} Td ({esc(line)}) Tj ET")
            y -= leading
        return y

    # Page 1: Title, Heading, P1, P2, Figure 1 image + Caption
    c1 = []
    y = 735
    y = text_block(c1, 56, y, ["Single-Cell Dynamics of Tissue Microenvironments Under Stress"], size=15, leading=20, font="/F2")
    y -= 6
    y = text_block(c1, 56, y, ["1. Introduction"], size=12, leading=16, font="/F2")
    y = text_block(c1, 56, y, wrap_lines(p1))
    y -= 8
    y = text_block(c1, 56, y, wrap_lines(p2))
    y -= 10
    # Draw Fig 1 image
    img_w, img_h = 460, 210
    img_y = y - img_h
    c1.append(f"q {img_w} 0 0 {img_h} 76 {img_y} cm /Im1 Do Q")
    y = img_y - 16
    y = text_block(c1, 76, y, wrap_lines("Figure 1. Overview of single-cell profiling across experimental cohorts. (A) Marker distribution. (B) Cluster proportions.", 78), size=9.5, leading=12.5)

    # Page 2: Heading, P3, P4, Figure 2 image + Caption
    c2 = []
    y = 735
    y = text_block(c2, 56, y, ["2. Results and Trajectory Analysis"], size=12, leading=16, font="/F2")
    y = text_block(c2, 56, y, wrap_lines(p3))
    y -= 8
    y = text_block(c2, 56, y, wrap_lines(p4))
    y -= 10
    img_y2 = y - img_h
    c2.append(f"q {img_w} 0 0 {img_h} 76 {img_y2} cm /Im2 Do Q")
    y = img_y2 - 16
    y = text_block(c2, 76, y, wrap_lines("Figure 2. Trajectory inference and pathway enrichment across stress conditions.", 78), size=9.5, leading=12.5)

    # Page 3: Table 1 + P5 + P6
    c3 = []
    y = 735
    y = text_block(c3, 56, y, ["Table 1. Summary of sequenced cohorts and quality metrics."], size=9.5, leading=13, font="/F2")
    # Simple drawn table grid
    tx, ty, tw, th = 56, y - 90, 480, 88
    c3.append(f"0.8 w {tx} {ty} {tw} {th} re S")
    c3.append(f"{tx} {ty + 62} m {tx + tw} {ty + 62} l S")
    c3.append(f"{tx} {ty + 32} m {tx + tw} {ty + 32} l S")
    text_block(c3, tx + 10, ty + 70, ["Cohort          Samples      Median Genes      QC Pass Rate"], size=9.5, leading=12, font="/F2")
    text_block(c3, tx + 10, ty + 42, ["Control         12           2,840             94.2%"], size=9.5, leading=12)
    text_block(c3, tx + 10, ty + 14, ["Stress          12           2,915             93.8%"], size=9.5, leading=12)
    y = ty - 24
    y = text_block(c3, 56, y, ["3. Discussion"], size=12, leading=16, font="/F2")
    y = text_block(c3, 56, y, wrap_lines(p5))
    y -= 8
    y = text_block(c3, 56, y, wrap_lines(p6))

    # Page 4: Extended paragraphs + References
    c4 = []
    y = 735
    for extra_i in range(4):
        y = text_block(c4, 56, y, wrap_lines(f"Supplementary validation experiment {extra_i + 1}: " + p3))
        y -= 6
    y -= 10
    y = text_block(c4, 56, y, ["References"], size=12, leading=16, font="/F2")
    y = text_block(c4, 56, y, ["1. Smith A, Lee B. Single-cell atlases of tissue stress responses. Nature 2024; 620:112-124."], size=9.5, leading=13)
    y = text_block(c4, 56, y, ["2. Chen Y, Patel R. Trajectory inference in complex microenvironments. Cell 2025; 188:45-61."], size=9.5, leading=13)

    # Assemble PDF objects
    objs = []
    def add_obj(data: bytes) -> int:
        objs.append(data)
        return len(objs)

    f1_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    f2_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    def add_img(im: Image.Image) -> int:
        raw = zlib.compress(im.tobytes())
        header = f"<< /Type /XObject /Subtype /Image /Width {im.width} /Height {im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {len(raw)} >>\nstream\n".encode()
        return add_obj(header + raw + b"\nendstream")

    im1_id = add_img(fig1)
    im2_id = add_img(fig2)

    page_ids = []
    pages_placeholder_idx = len(objs) + 1  # reserve ID

    # Build content streams first
    content_ids = []
    for cmds in [c1, c2, c3, c4]:
        stream = "\n".join(cmds).encode("latin-1", "replace")
        content_ids.append(add_obj(f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream"))

    res_id = add_obj(f"<< /Font << /F1 {f1_id} 0 R /F2 {f2_id} 0 R >> /XObject << /Im1 {im1_id} 0 R /Im2 {im2_id} 0 R >> >>".encode())
    pages_id = len(objs) + 1
    objs.append(b"")  # placeholder for /Pages

    for cid in content_ids:
        page_ids.append(add_obj(f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] /Resources {res_id} 0 R /Contents {cid} 0 R >>".encode()))

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objs[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode()
    catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode())

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode())
        out.extend(body)
        out.extend(b"\nendobj\n")
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode())
    out.extend(f"trailer\n<< /Size {len(objs) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode())
    OUT.write_bytes(out)
    print(f"Wrote {OUT} ({len(out)} bytes)")


if __name__ == "__main__":
    build_pdf()
