from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

NS = {
    "main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "rel": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}


def _column_number(reference: str) -> int:
    letters = "".join(char for char in reference if char.isalpha())
    number = 0
    for char in letters:
        number = number * 26 + ord(char.upper()) - ord("A") + 1
    return number


def load_board(path: Path, size: int = 20) -> tuple[list[list[str]], list[str]]:
    with ZipFile(path) as archive:
        shared_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
        shared = [
            "".join(node.text or "" for node in item.iter(f"{{{NS['main']}}}t"))
            for item in shared_root.findall("main:si", NS)
        ]
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        relation_map = {
            item.attrib["Id"]: item.attrib["Target"] for item in relationships
        }
        sheet = workbook.find("main:sheets/main:sheet", NS)
        if sheet is None:
            raise ValueError("Workbook has no worksheet")
        target = relation_map[sheet.attrib[f"{{{NS['rel']}}}id"]]
        worksheet_path = target if target.startswith("xl/") else f"xl/{target}"
        worksheet = ET.fromstring(archive.read(worksheet_path))
        values: dict[str, str] = {}
        for cell in worksheet.findall(".//main:c", NS):
            value = cell.find("main:v", NS)
            if value is None:
                continue
            text = value.text or ""
            if cell.attrib.get("t") == "s":
                text = shared[int(text)]
            values[cell.attrib["r"]] = text

    grid = [
        [values.get(f"{chr(ord('A') + column)}{row}", "") for column in range(size)]
        for row in range(1, size + 1)
    ]
    todos = [
        values[reference]
        for reference in sorted(
            values,
            key=lambda ref: int("".join(filter(str.isdigit, ref))),
        )
        if int("".join(filter(str.isdigit, reference))) >= 30
        and values[reference].strip()
        and _column_number(reference) == 1
    ]
    return grid, todos
