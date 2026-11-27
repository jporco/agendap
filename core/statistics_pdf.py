"""Vector charts for the statistics presentation export."""

from reportlab.graphics.shapes import Drawing, String, Rect
from reportlab.graphics.charts.piecharts import Pie
from reportlab.graphics.charts.barcharts import HorizontalBarChart, VerticalBarChart
from reportlab.graphics.charts.lineplots import LinePlot
from reportlab.lib.colors import HexColor

PALETTE = ["#579ef1", "#2db99d", "#f39a52", "#ae88ed", "#e56f95", "#c5a643", "#449fae", "#91b25f", "#bf764b", "#aaa0f6"]


def chart_drawing(rows, key, label, duration, average, kind, series, font):
    def value(row):
        return row["averages" if average and duration else "totals"].get(key) or 0
    entries = sorted([(row, PALETTE[i % len(PALETTE)]) for i, row in enumerate(rows)],
        key=lambda pair: (-value(pair[0]), pair[0]["name"].casefold()))
    drawing = Drawing(493, 260)
    ink = HexColor("#24354b")
    drawing.add(String(0, 245, label, fontName=font, fontSize=11, fillColor=ink))
    drawing.add(String(0, 228, ("Média" if average and duration else "Total") + (" · minutos" if duration else " · atendimentos"),
        fontName=font, fontSize=8, fillColor=ink))
    if not any(value(row) for row, _ in entries):
        drawing.add(String(0, 125, "Sem valores no período selecionado.", fontName=font,fontSize=10,fillColor=ink))
        return drawing
    if kind == "pie":
        chart = Pie()
        chart.x, chart.y, chart.width, chart.height = 0, 15, 195, 195
        chart.data = [value(row) for row, _ in entries]
        chart.labels = []
        for i, (_, color) in enumerate(entries):
            chart.slices[i].fillColor = HexColor(color)
            chart.slices[i].strokeColor = None
        drawing.add(chart)
    elif kind == "lines" and series:
        chart = LinePlot()
        chart.x, chart.y, chart.width, chart.height = 38, 35, 255, 170
        chart.data = []
        for row, _ in entries:
            chart.data.append([(i, value(next(item for item in period["rows"] if item["id"] == row["id"]))) for i, period in enumerate(series)])
        chart.xValueAxis.valueMin = 0
        chart.xValueAxis.valueMax = max(1, len(series)-1)
        ticks = sorted({round(i*(len(series)-1)/min(4,max(1,len(series)-1))) for i in range(min(4,max(1,len(series)-1))+1)})
        chart.xValueAxis.valueSteps = ticks
        chart.xValueAxis.labelTextFormat = lambda v: "/".join(reversed(series[int(v)]["start"][5:].split("-")))
        for i, (_, color) in enumerate(entries):
            chart.lines[i].strokeColor = HexColor(color)
        chart.yValueAxis.valueMin = 0
        chart.xValueAxis.labels.fontName = chart.yValueAxis.labels.fontName = font
        chart.xValueAxis.labels.fontSize = chart.yValueAxis.labels.fontSize = 7
        drawing.add(chart)
    else:
        # All technicians remain in the accompanying table; charts show the leading 12 legibly.
        shown = entries[:12]
        chart = VerticalBarChart() if kind == "columns" else HorizontalBarChart()
        chart.x, chart.y, chart.width, chart.height = 35, 35, 260, 170
        chart.data = [[value(row) for row, _ in shown]]
        chart.categoryAxis.categoryNames = [str(i+1) for i in range(len(shown))]
        chart.valueAxis.valueMin = 0
        chart.categoryAxis.labels.fontName = chart.valueAxis.labels.fontName = font
        chart.categoryAxis.labels.fontSize = chart.valueAxis.labels.fontSize = 7
        for i, (_, color) in enumerate(shown):
            chart.bars[(0,i)].fillColor = HexColor(color)
        drawing.add(chart)
    x = 215 if kind == "pie" else 315
    for i, (row, color) in enumerate(entries[:12]):
        y = 202-i*15
        drawing.add(Rect(x,y-2,6,6,fillColor=HexColor(color),strokeColor=None))
        name = row["name"]
        width = 32 if kind == "pie" else 22
        text = name if len(name)<=width else name[:width-1]+"…"
        if kind not in {"pie","lines"}: text = f"{i+1}. {text}"
        drawing.add(String(x+11,y,text,fontName=font,fontSize=8,fillColor=ink))
        from .technician_statistics import format_indicator
        drawing.add(String(490,y,format_indicator(value(row),duration),fontName=font,fontSize=8,fillColor=ink,textAnchor="end"))
    if len(entries)>12:
        drawing.add(String(0,5,"Demais técnicos e valores completos na tabela.",fontName=font,fontSize=8,fillColor=ink))
    return drawing
