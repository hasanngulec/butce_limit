#!/usr/bin/env python3

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime

import openpyxl


def load_env_file():
    env_path = os.path.join(os.getcwd(), ".env")
    if not os.path.exists(env_path):
        return

    with open(env_path, "r", encoding="utf-8") as env_file:
        for raw_line in env_file:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            os.environ.setdefault(key, value)


def require_env(name):
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Eksik ortam degiskeni: {name}")
    return value


def json_default(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    raise TypeError(f"JSON'a cevrilemeyen tip: {type(value)!r}")


def serialize_cell(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


def rest_request(base_url, service_key, resource, method="GET", payload=None, params=None):
    url = f"{base_url.rstrip('/')}/rest/v1/{resource}"
    if params:
        query_string = urllib.parse.urlencode(params, doseq=True)
        url = f"{url}?{query_string}"

    data = None
    if payload is not None:
        data = json.dumps(payload, default=json_default).encode("utf-8")

    request = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Prefer": "return=representation",
        },
    )

    try:
        with urllib.request.urlopen(request) as response:
            body = response.read().decode("utf-8")
            return json.loads(body) if body else None
    except urllib.error.HTTPError as exc:
        details = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Supabase istegi basarisiz oldu ({exc.code}): {details}") from exc


def file_checksum(file_path):
    hasher = hashlib.sha256()
    with open(file_path, "rb") as file_obj:
        for chunk in iter(lambda: file_obj.read(65536), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def chunked(items, chunk_size):
    for index in range(0, len(items), chunk_size):
        yield items[index : index + chunk_size]


def import_sheet(base_url, service_key, source_file, checksum, worksheet):
    header_values = [serialize_cell(value) for value in next(worksheet.iter_rows(min_row=1, max_row=1, values_only=True))]

    batch_payload = [
        {
            "source_file": source_file,
            "source_checksum": checksum,
            "sheet_name": worksheet.title,
            "header_values": header_values,
            "total_rows": 0,
        }
    ]
    batch_response = rest_request(
        base_url,
        service_key,
        "powerbi_import_batches",
        method="POST",
        payload=batch_payload,
    )
    batch_id = batch_response[0]["id"]

    rows_to_insert = []
    imported_count = 0
    for excel_row_number, row in enumerate(worksheet.iter_rows(min_row=2, values_only=True), start=2):
        row_values = [serialize_cell(value) for value in row]
        if not any(value not in (None, "") for value in row_values):
            continue
        rows_to_insert.append(
            {
                "batch_id": batch_id,
                "row_number": excel_row_number,
                "row_values": row_values,
            }
        )

    for chunk in chunked(rows_to_insert, 200):
        rest_request(
            base_url,
            service_key,
            "powerbi_import_rows",
            method="POST",
            payload=chunk,
        )
        imported_count += len(chunk)

    rest_request(
        base_url,
        service_key,
        "powerbi_import_batches",
        method="PATCH",
        payload={"total_rows": imported_count},
        params={"id": f"eq.{batch_id}"},
    )

    return {
        "batch_id": batch_id,
        "sheet_name": worksheet.title,
        "rows_imported": imported_count,
    }


def main():
    parser = argparse.ArgumentParser(description="Excel dosyasini Supabase'e ham haliyle aktarir.")
    parser.add_argument("file_path", help="Aktarilacak xlsx dosya yolu")
    args = parser.parse_args()

    load_env_file()

    base_url = require_env("SUPABASE_URL")
    service_key = require_env("SUPABASE_SERVICE_ROLE_KEY")
    file_path = os.path.abspath(args.file_path)

    if not os.path.exists(file_path):
        raise RuntimeError(f"Dosya bulunamadi: {file_path}")

    workbook = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
    checksum = file_checksum(file_path)

    results = []
    for worksheet in workbook.worksheets:
        results.append(import_sheet(base_url, service_key, os.path.basename(file_path), checksum, worksheet))

    print(
        json.dumps(
            {
                "ok": True,
                "file": os.path.basename(file_path),
                "sheets": results,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
