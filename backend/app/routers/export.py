"""Excel downloads of customers and their entries. Reading only: nothing is changed."""

import io
import re
import secrets
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.worksheet import Worksheet
from sqlmodel import Session, select

from ..auth import record
from ..db import get_session
from ..i18n import language_of, tr
from ..models import Customer, Transaction

router = APIRouter(prefix="/export", tags=["export"])

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MONEY = '"₹"#,##0.00'
WHEN = "dd-mmm-yyyy hh:mm"

HEADINGS = {
    "en": {"customers": "Customers", "entries": "Entries", "name": "Name", "phone": "Phone", "udhaar": "Credit given",
           "paid": "Paid", "balance": "Balance", "last": "Last entry", "date": "Date", "type": "Type",
           "amount": "Amount", "mode": "Paid by", "note": "Note", "credit": "Credit", "payment": "Payment",
           "total": "Total", "cash": "Cash", "upi": "UPI", "discount": "Discount"},
    "hi": {"customers": "ग्राहक", "entries": "लेन-देन", "name": "नाम", "phone": "फ़ोन", "udhaar": "उधार दिया",
           "paid": "जमा", "balance": "बाकी", "last": "आख़िरी एंट्री", "date": "तारीख़", "type": "प्रकार",
           "amount": "रकम", "mode": "तरीका", "note": "टिप्पणी", "credit": "उधार", "payment": "भुगतान",
           "total": "कुल", "cash": "नकद", "upi": "UPI", "discount": "छूट"},
    "ta": {"customers": "வாடிக்கையாளர்கள்", "entries": "பதிவுகள்", "name": "பெயர்", "phone": "தொலைபேசி",
           "udhaar": "கொடுத்த கடன்", "paid": "செலுத்தியது", "balance": "பாக்கி", "last": "கடைசிப் பதிவு",
           "date": "தேதி", "type": "வகை", "amount": "தொகை", "mode": "முறை", "note": "குறிப்பு", "credit": "கடன்",
           "payment": "செலுத்தல்", "total": "மொத்தம்", "cash": "ரொக்கம்", "upi": "UPI",
           "discount": "தள்ளுபடி"},
}


def _write(sheet: Worksheet, headings: list[str], rows: list[list], money: set[int], widths: list[int]) -> None:
    sheet.append(headings)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="0F766E")
        cell.alignment = Alignment(vertical="center")
    for row in rows:
        sheet.append(row)
        for index, cell in enumerate(sheet[sheet.max_row]):
            if isinstance(cell.value, str):
                cell.data_type = "s"  # a name like "=HYPERLINK(...)" stays text, never a formula
            elif index in money:
                cell.number_format = MONEY
            elif hasattr(cell.value, "year"):
                cell.number_format = WHEN
    for index, width in enumerate(widths):
        sheet.column_dimensions[chr(ord("A") + index)].width = width
    sheet.freeze_panes = "A2"
    # Guards against accidental edits in Excel. The stored records are protected in the database.
    sheet.protection.sheet = True
    sheet.protection.password = secrets.token_hex(8)
    sheet.protection.autoFilter = False
    sheet.protection.formatColumns = False


def build(session: Session, customers: list[Customer], lang: str) -> bytes:
    h = HEADINGS[lang]
    ids = [c.id for c in customers]
    entries = session.exec(
        select(Transaction).where(Transaction.customer_id.in_(ids))
        .order_by(Transaction.created_at, Transaction.id)
    ).all()
    names = {c.id: c.name for c in customers}

    summary = []
    for customer in customers:
        own = [t for t in entries if t.customer_id == customer.id]
        given = sum(t.amount for t in own if t.type == "udhaar")
        paid = sum(t.amount for t in own if t.type == "payment")
        summary.append([customer.name, customer.phone, round(given, 2), round(paid, 2), round(given - paid, 2),
                        own[-1].created_at if own else None])
    summary.sort(key=lambda row: -row[4])
    if len(summary) > 1:
        summary.append([h["total"], "", *(round(sum(r[i] for r in summary), 2) for i in (2, 3, 4)), None])

    rows = [[t.created_at, names[t.customer_id], h["credit"] if t.type == "udhaar" else h["payment"], t.amount,
             h.get(t.mode, "") if t.mode else "", t.note] for t in entries]

    book = Workbook()
    first = book.active
    first.title = h["customers"]
    _write(first, [h[k] for k in ("name", "phone", "udhaar", "paid", "balance", "last")], summary,
           {2, 3, 4}, [24, 18, 16, 14, 14, 20])
    _write(book.create_sheet(h["entries"]), [h[k] for k in ("date", "name", "type", "amount", "mode", "note")], rows,
           {3}, [20, 24, 14, 14, 12, 30])

    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def _download(content: bytes, name: str) -> Response:
    return Response(content, media_type=XLSX, headers={
        "Content-Disposition": f'attachment; filename="{name}-{date.today().isoformat()}.xlsx"',
        "Cache-Control": "no-store",
    })


# A plain link cannot set Accept-Language, so the language is a query parameter.
@router.get("/customers.xlsx")
def all_customers(lang: Optional[str] = None, session: Session = Depends(get_session)):
    customers = session.exec(select(Customer).order_by(Customer.name)).all()
    content = build(session, customers, language_of(lang))
    record(session, "export", customers="all")
    session.commit()
    return _download(content, "kanakku-pillai-all-customers")


@router.get("/customers/{customer_id}.xlsx")
def one_customer(customer_id: int, lang: Optional[str] = None, session: Session = Depends(get_session)):
    customer = session.get(Customer, customer_id)
    if not customer:
        raise HTTPException(404, tr(language_of(lang), "customer_not_found"))
    slug = re.sub(r"[^a-z0-9]+", "-", customer.name.lower()).strip("-")[:40] or f"customer-{customer.id}"
    content = build(session, [customer], language_of(lang))
    record(session, "export", customers=customer.name)
    session.commit()
    return _download(content, f"kanakku-pillai-{slug}")
