from pathlib import Path
from xml.sax.saxutils import escape
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

root = Path(__file__).resolve().parents[1]
out = root / "output/pdf/RouteSphere-Submission.pdf"
out.parent.mkdir(parents=True, exist_ok=True)
navy = colors.HexColor("#273724")
accent = colors.HexColor("#436640")
pale = colors.HexColor("#EDF1DE")
body = ParagraphStyle("body", fontName="Helvetica", textColor=navy, fontSize=10, leading=14, spaceAfter=8)
heading = ParagraphStyle("heading", parent=body, fontName="Helvetica-Bold", fontSize=16, leading=20, spaceBefore=10)
title = ParagraphStyle("title", parent=heading, fontSize=35, leading=40, spaceAfter=13)
cell = ParagraphStyle("cell", parent=body, fontSize=8.5, leading=11, spaceAfter=0)
story = []

def text(value, style=body):
    story.append(Paragraph(escape(value), style))

def table(rows, widths):
    content = [[Paragraph("<b>" + escape(item) + "</b>" if index == 0 else escape(item), cell)
                for item in row] for index, row in enumerate(rows)]
    result = Table(content, colWidths=widths, hAlign="LEFT", repeatRows=1)
    result.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, 0), pale),
        ("LINEBELOW", (0, 0), (-1, -1), .5, pale),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.extend([result, Spacer(1, 9)])

readme = (root / "README.md").read_text(encoding="utf-8")
rows = [list(map(str.strip, row.strip("|").split("|"))) for row in readme.splitlines()
        if row.startswith("| ") and not row.startswith("| ---")]
text("RouteSphere", title)
text("Dispatch, fleet, and shipment tracking")
text("Project overview", heading)
text("RouteSphere connects shipment orders, vehicle assignments, loading, simulated GPS, route planning, customer tracking, and proof of delivery. Dispatchers work from a horizontal navigation bar and a map beside the shipment queue.")
text("Local demonstration", heading)
text("Open http://127.0.0.1:44380/. The setup script generates a local demo password in .env.")
table([row for row in rows if row[0] == "Role" or "@" in row[1]], [106, 152, 230])
text("GPS capstone", heading)
text("The service preserves valid GPS events by shipment and event ID. Late events remain in history. A duplicate creates no record, and only a newer ordered event changes the latest projection. GPS does not change the shipment state.")
text("Architecture", heading)
text("Next.js presents role-scoped views. Express enforces assignments and transitions. PostgreSQL stores GPS and shipment state. FastAPI estimates routes and ETA. Redis and BullMQ support asynchronous notification dispatch in Compose.")
story.append(PageBreak())
text("Verification and evidence", heading)
table([
    ["Check", "Recorded result"],
    ["Build and browser", "TypeScript and production build passed. Browser tests covered desktop map selection and private mobile customer tracking."],
    ["Database workflow", "Concurrent assignment, ordered GPS, signed replay, capacity, proof, authorization and retry checks passed."],
    ["Route calculation", "Two Python tests passed for ETA, coordinates, capacity and delivery windows."],
    ["Database restore", "The restored copy contained four sample shipments and the projected location for RS-2041."],
], [147, 341])
text("Dispatch board", heading)
story.extend([Image(str(root / "docs/dispatch-board.png"), width=488, height=274.5, hAlign="LEFT"), Spacer(1, 9)])
text("Simulation boundaries", heading)
text("Map paths are illustrative. Route estimates use straight-line distance, a fixed speed, capacity and service windows. Notifications and shipping labels are simulated.")
story.append(PageBreak())
text("Assessment coverage", heading)
table([row for row in rows if row[0] == "#" or row[0].isdigit()], [28, 127, 333])
text("The README, architecture and ER diagram, API examples, and incident review accompany this report. Hosted deployment and live provider evidence remain.")
def frame(canvas, document):
    canvas.setFillColor(accent)
    canvas.rect(50, 787, 43, 2, fill=1, stroke=0)
    canvas.setFillColor(navy)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(50, 801, "ROUTESPHERE / PROJECT SUBMISSION")
    canvas.drawString(50, 34, "LOCAL REVIEW EDITION")
    canvas.drawRightString(545, 34, str(document.page))

document = SimpleDocTemplate(str(out), pagesize=A4, leftMargin=50, rightMargin=50,
                             topMargin=60, bottomMargin=54, title="RouteSphere Project Submission")
document.build(story, onFirstPage=frame, onLaterPages=frame)
