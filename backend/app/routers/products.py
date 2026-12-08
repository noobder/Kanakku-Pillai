"""Add, change and import the shop's own products."""

import csv
import io
import re
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from pydantic import BaseModel, Field
from sqlalchemy import func, update
from sqlmodel import Session, select

from ..auth import admin_user, current_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Distributor, Item, User
from ..parser.text import normalize
from .items import item_out

router = APIRouter(tags=["products"], dependencies=[Depends(current_user)])

UNIT_NAMES = {
    "kg": "kg", "kgs": "kg", "kilo": "kg", "kilogram": "kg", "g": "g", "gm": "g", "gram": "g",
    "litre": "litre", "liter": "litre", "l": "litre", "ltr": "litre",
    "packet": "packet", "pkt": "packet", "pack": "packet", "packets": "packet",
    "piece": "piece", "pc": "piece", "pcs": "piece", "pieces": "piece", "nos": "piece", "": "piece",
}
NO_SUPPLIER = "Not set"
MAX_BYTES, MAX_ROWS = 1_000_000, 2000

# column in the file -> accepted headings
COLUMNS = {
    "name": {"name", "product", "product name", "item", "item name"},
    "qty": {"quantity", "qty", "stock"},
    "unit": {"unit"},
    "price": {"price", "selling price", "rate", "mrp"},
    "avg_daily_sales": {"daily sales", "sold per day", "average daily sales"},
    "case_size": {"case size", "units per case"},
    "reorder_level": {"warn below", "alert below", "minimum stock", "reorder level"},
    "distributor": {"distributor", "supplier"},
    "distributor_phone": {"distributor phone", "supplier phone"},
    "aliases": {"other names", "aliases", "also called"},
}
TEMPLATE = [
    ["Name", "Quantity", "Unit", "Price", "Daily sales", "Case size", "Distributor", "Distributor phone", "Other names",
     "Warn below"],
    ["Parle-G", 48, "packet", 10, 12, 24, "Agarwal Traders", "9999900001", "biscuit, parle ji", 24],
    ["Sugar", 25, "kg", 45, 4, 10, "Agarwal Traders", "9999900001", "cheeni, chini", 5],
]


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    price: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    qty: float = Field(default=0, ge=0, le=1_000_000, allow_inf_nan=False)
    unit: str = "piece"
    avg_daily_sales: float = Field(default=0, ge=0, le=100_000, allow_inf_nan=False)
    case_size: int = Field(default=1, ge=1, le=10_000)
    distributor: str = Field(default="", max_length=60)
    distributor_phone: str = Field(default="", max_length=25)
    aliases: str = Field(default="", max_length=200)
    reorder_level: float = Field(default=0, ge=0, le=1_000_000, allow_inf_nan=False)


class ProductChange(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    price: Optional[float] = Field(default=None, gt=0, le=1_000_000, allow_inf_nan=False)
    qty: Optional[float] = Field(default=None, ge=0, le=1_000_000, allow_inf_nan=False)
    add_qty: Optional[float] = Field(default=None, gt=0, le=1_000_000, allow_inf_nan=False)
    unit: Optional[str] = None
    avg_daily_sales: Optional[float] = Field(default=None, ge=0, le=100_000, allow_inf_nan=False)
    case_size: Optional[int] = Field(default=None, ge=1, le=10_000)
    distributor: Optional[str] = Field(default=None, max_length=60)
    distributor_phone: Optional[str] = Field(default=None, max_length=25)
    aliases: Optional[str] = Field(default=None, max_length=200)
    reorder_level: Optional[float] = Field(default=None, ge=0, le=1_000_000, allow_inf_nan=False)
    active: Optional[bool] = None


def unit_of(raw: str, lang: str) -> str:
    unit = UNIT_NAMES.get(str(raw or "").strip().lower())
    if not unit:
        raise HTTPException(400, tr(lang, "bad_unit", unit=str(raw)[:20]))
    return unit


def clean_aliases(raw: str) -> str:
    return ",".join(a.strip() for a in raw.split(",") if a.strip())


def find_item(session: Session, name: str) -> Optional[Item]:
    key = normalize(name)
    return next((i for i in session.exec(select(Item)).all() if normalize(i.name) == key), None)


def distributor_for(session: Session, name: str, phone: str = "") -> Distributor:
    name = " ".join(name.split()) or NO_SUPPLIER
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 10:
        digits = "91" + digits
    found = next((d for d in session.exec(select(Distributor)).all() if d.name.lower() == name.lower()), None)
    if found:
        if digits and not found.phone:
            found.phone = digits
            session.add(found)
        return found
    distributor = Distributor(name=name, phone=digits)
    session.add(distributor)
    session.flush()
    return distributor


def out(session: Session, item: Item) -> dict:
    distributor = session.get(Distributor, item.distributor_id)
    return {**item_out(item), "distributor_name": distributor.name if distributor else ""}


def add_product(session: Session, body: ProductIn, lang: str) -> Item:
    name = " ".join(body.name.split())
    if not normalize(name):
        raise HTTPException(400, tr(lang, "bad_product_name"))
    existing = find_item(session, name)
    if existing and existing.active:
        raise HTTPException(409, tr(lang, "product_exists", name=existing.name))
    values = dict(name=name, qty=body.qty, unit=unit_of(body.unit, lang), price=body.price,
                  avg_daily_sales=body.avg_daily_sales, case_size=body.case_size, aliases=clean_aliases(body.aliases),
                  distributor_id=distributor_for(session, body.distributor, body.distributor_phone).id, active=True,
                  reorder_level=body.reorder_level)
    item = existing or Item(**values)
    for key, value in values.items():  # a removed product with this name comes back
        setattr(item, key, value)
    session.add(item)
    session.flush()
    record(session, "product_added", name=name, price=item.price, qty=item.qty, unit=item.unit)
    return item


@router.post("/items", status_code=201)
def create(body: ProductIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    item = add_product(session, body, lang)
    session.commit()
    return out(session, item)


@router.patch("/items/{item_id}")
def change(item_id: int, body: ProductChange, session: Session = Depends(get_session), lang: str = Depends(get_lang), who: User = Depends(current_user)):
    item = session.get(Item, item_id)
    if not item or not item.active:
        raise HTTPException(404, tr(lang, "item_not_found"))
    if who.role == "employee" and set(body.model_dump(exclude_unset=True)) - {"add_qty"}:
        raise HTTPException(403, tr(lang, "admin_only"))
    before = {"price": item.price, "qty": item.qty}
    data = body.model_dump(exclude_none=True, exclude={"add_qty", "distributor", "distributor_phone"})
    if "name" in data:
        data["name"] = " ".join(data["name"].split())
        other = find_item(session, data["name"])
        if other and other.id != item.id:
            raise HTTPException(409, tr(lang, "product_exists", name=other.name))
    if "unit" in data:
        data["unit"] = unit_of(data["unit"], lang)
    if "aliases" in data:
        data["aliases"] = clean_aliases(data["aliases"])
    for key, value in data.items():
        setattr(item, key, value)
    if body.distributor is not None:
        item.distributor_id = distributor_for(session, body.distributor, body.distributor_phone or "").id
    session.add(item)
    session.flush()
    if body.add_qty:  # one statement, so a sale at the same moment is not lost
        session.exec(update(Item).where(Item.id == item.id).values(qty=func.round(Item.qty + body.add_qty, 3))
                     .execution_options(synchronize_session=False))
        session.refresh(item)

    if data.get("active") is False:
        record(session, "product_removed", name=item.name)
    else:
        changes = {k: [before[k], getattr(item, k)] for k in before if before[k] != getattr(item, k)}
        record(session, "product_changed", name=item.name, unit=item.unit, **changes)
    session.commit()
    session.refresh(item)
    return out(session, item)


# ------------------------------------------------------------------ upload a list

def _rows(filename: str, content: bytes, lang: str) -> list[list]:
    try:
        if filename.lower().endswith(".csv"):
            return [row for row in csv.reader(io.StringIO(content.decode("utf-8-sig")))]
        book = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        return [list(row) for row in book.worksheets[0].iter_rows(values_only=True, max_row=MAX_ROWS + 1)]
    except Exception as error:  # not a spreadsheet at all
        raise HTTPException(400, tr(lang, "bad_file")) from error


def _number(value, default: float) -> float:
    if value is None or str(value).strip() == "":
        return default
    return float(str(value).replace(",", "").replace("₹", "").strip())


def read_list(session: Session, filename: str, content: bytes, lang: str) -> list[dict]:
    rows = _rows(filename, content, lang)
    if not rows:
        raise HTTPException(400, tr(lang, "bad_file"))
    headings = [str(h or "").strip().lower() for h in rows[0]]
    where = {field: i for field, names in COLUMNS.items() for i, h in enumerate(headings) if h in names}
    if "name" not in where or "price" not in where:
        raise HTTPException(400, tr(lang, "missing_columns"))

    seen: set[str] = set()
    result = []
    for number, row in enumerate(rows[1:MAX_ROWS + 1], start=2):
        def cell(field):
            index = where.get(field)
            return row[index] if index is not None and index < len(row) else None

        name = " ".join(str(cell("name") or "").split())
        if not any(str(v or "").strip() for v in row):
            continue
        entry = {"row": number, "name": name[:60], "action": "error", "problem": "", "data": None}
        try:
            if not normalize(name):
                raise ValueError(tr(lang, "bad_product_name"))
            if normalize(name) in seen:
                raise ValueError(tr(lang, "twice_in_file"))
            seen.add(normalize(name))
            existing = find_item(session, name)
            data = {"name": name, "price": _number(cell("price"), 0)}
            # An empty cell leaves an existing product's value as it is.
            for field in ("qty", "avg_daily_sales", "case_size", "reorder_level"):
                if cell(field) not in (None, ""):
                    data[field] = _number(cell(field), 0)
            if cell("unit") not in (None, ""):
                data["unit"] = unit_of(cell("unit"), lang)
            for field in ("distributor", "distributor_phone", "aliases"):
                if cell(field) not in (None, ""):
                    value = cell(field)
                    data[field] = str(int(value) if isinstance(value, float) else value).strip()
            ProductIn(**data)  # the same limits as the form
            entry.update(action="update" if existing and existing.active else "add", data=data)
        except HTTPException as error:
            entry["problem"] = error.detail
        except ValueError as error:
            text = str(error)
            entry["problem"] = tr(lang, "bad_number") if "validation error" in text or "float" in text else text
        result.append(entry)
    return result


@router.post("/items/import", dependencies=[Depends(admin_user)])
def import_list(file: UploadFile = File(...), commit: bool = Form(False), session: Session = Depends(get_session),
                lang: str = Depends(get_lang)):
    """Preview first (commit=false); nothing is saved until the owner confirms."""
    content = file.file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(413, tr(lang, "file_too_big"))
    entries = read_list(session, file.filename or "", content, lang)
    counts = {kind: sum(e["action"] == kind for e in entries) for kind in ("add", "update", "error")}
    if commit:
        for entry in entries:
            if entry["action"] == "add":
                add_product(session, ProductIn(**entry["data"]), lang)
            elif entry["action"] == "update":
                item = find_item(session, entry["name"])
                data = dict(entry["data"])
                data.pop("name")
                supplier = data.pop("distributor", None)
                phone = data.pop("distributor_phone", "")
                if "aliases" in data:
                    data["aliases"] = clean_aliases(data["aliases"])
                for key, value in data.items():
                    setattr(item, key, int(value) if key == "case_size" else value)
                if supplier:
                    item.distributor_id = distributor_for(session, supplier, phone).id
                session.add(item)
        record(session, "products_imported", added=counts["add"], updated=counts["update"], skipped=counts["error"])
        session.commit()
    return {"saved": commit, **counts, "rows": [{k: v for k, v in e.items() if k != "data"} | {
        "price": (e["data"] or {}).get("price"), "qty": (e["data"] or {}).get("qty"),
        "unit": (e["data"] or {}).get("unit")} for e in entries]}


@router.get("/items-template.xlsx")
def template():
    book = Workbook()
    sheet = book.active
    sheet.title = "Products"
    for row in TEMPLATE:
        sheet.append(row)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="0F766E")
    for index, width in enumerate([24, 10, 10, 10, 13, 11, 22, 18, 24, 12]):
        sheet.column_dimensions[chr(ord("A") + index)].width = width
    output = io.BytesIO()
    book.save(output)
    return Response(output.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="kanakku-pillai-products-template.xlsx"'})
