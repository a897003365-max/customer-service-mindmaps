"""Local Dify map. The bundled snapshot is the default data source."""
import argparse
import base64
import datetime
import hashlib
import http.server
import json
import os
import re
import subprocess
import threading
import time
import urllib.parse
import uuid
import webbrowser
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = 18196
HOST = f'127.0.0.1:{PORT}'
_CACHE_LOCK = threading.Lock()
_CACHED_PAYLOAD = None
_LAST_SYNC_TS = 0
LIVE = bool(os.getenv('DIFY_SSH_HOST'))
if LIVE:
    APP_ID = str(uuid.UUID(os.environ['DIFY_APP_ID']))
    DATASETS = {str(uuid.UUID(v)): k for k, v in json.loads(os.environ['DIFY_DATASET_IDS']).items()}
    CONTAINER = os.environ['DIFY_PG_CONTAINER']
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]*', CONTAINER):
        raise ValueError('Invalid PostgreSQL container name')


def _run_psql_query(sql: str) -> str:
    remote = f'docker exec -i {CONTAINER} psql -X -v ON_ERROR_STOP=1 -U postgres -d dify -t -A'
    cmd = ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
           '--', os.environ['DIFY_SSH_HOST'], remote]
    return subprocess.check_output(cmd, input=sql.encode(), timeout=30).decode().strip()


def _decode_embedded_catalog(code: str):
    if "b64decode(" not in code:
        return {}
    try:
        frag = code.split("b64decode(")[1].split(")")[0].strip("'\"")
        raw = zlib.decompress(base64.b64decode(frag))
        return json.loads(raw)
    except Exception:
        return {}


def build_synced_mindmap_payload():
    sql = f"""
    SELECT json_build_object(
      'app', (SELECT json_build_object('id', a.id, 'name', a.name, 'mode', a.mode, 'workflow_id', a.workflow_id) FROM apps a WHERE a.id = '{APP_ID}'),
      'workflow', (SELECT json_build_object('id', w.id, 'version', w.version, 'updated_at', w.updated_at, 'graph', w.graph::json) FROM workflows w WHERE w.id = (SELECT workflow_id FROM apps WHERE id = '{APP_ID}')),
      'datasets', (
        SELECT json_agg(json_build_object(
          'id', d.id,
          'name', d.name,
          'updated_at', d.updated_at,
          'doc_count', (SELECT count(*) FROM documents doc WHERE doc.dataset_id = d.id AND doc.enabled = true AND doc.archived = false),
          'word_count', (SELECT coalesce(sum(doc.word_count), 0) FROM documents doc WHERE doc.dataset_id = d.id AND doc.enabled = true AND doc.archived = false),
          'latest_doc_time', (SELECT max(doc.updated_at) FROM documents doc WHERE doc.dataset_id = d.id AND doc.enabled = true),
          'groups', (
            SELECT json_agg(g_row) FROM (
              SELECT split_part(doc.name, '|', 1) AS prefix,
                     split_part(split_part(doc.name, '|', 2), '/', 1) AS category,
                     count(*) AS count,
                     max(doc.updated_at) AS latest_time,
                     (array_agg(split_part(doc.name, '|', 2) ORDER BY doc.updated_at DESC))[1:12] AS sample_items
              FROM documents doc
              WHERE doc.dataset_id = d.id AND doc.enabled = true AND doc.archived = false
              GROUP BY 1, 2
              ORDER BY count(*) DESC
              LIMIT 25
            ) g_row
          )
        ) ORDER BY d.updated_at DESC)
        FROM datasets d
      )
    );
    """
    raw_json = _run_psql_query(sql)
    data = json.loads(raw_json)
    for ds in data['datasets']:
        ds['id'] = DATASETS.get(ds['id'], ds['id'])
    wf = data.get("workflow") or {}
    graph = wf.get("graph") or {}
    nodes = graph.get("nodes") or []
    datasets = {d["id"]: d for d in (data.get("datasets") or []) if d}

    # Extract node bindings and embedded catalogs
    kr_bindings = {}
    code_nodes = {}
    for n in nodes:
        nid = n.get("id")
        nd = n.get("data") or {}
        ntype = nd.get("type")
        if ntype == "knowledge-retrieval":
            ds_ids = [DATASETS.get(k, k) for k in (nd.get("dataset_ids") or [])]
            kr_bindings[nid] = {
                "node_id": nid,
                "title": nd.get("title"),
                "dataset_ids": ds_ids,
                "datasets": [datasets[did] for did in ds_ids if did in datasets]
            }
        elif ntype == "code":
            code_nodes[nid] = nd.get("code") or ""

    mat_catalog = _decode_embedded_catalog(code_nodes.get("mds_material_prepare", ""))
    prod_catalog = _decode_embedded_catalog(code_nodes.get("mds_catalog_prepare", ""))
    qc_guide = _decode_embedded_catalog(code_nodes.get("mds_qc_gate", ""))

    # Calculate drift / consistency checks between Dify KB and Workflow embedded catalog
    kb_catalog_ds = datasets.get("catalog") or {}
    kb_catalog_count = kb_catalog_ds.get("doc_count", 0)
    emb_catalog_count = len(prod_catalog.get("series") or [])

    kb_formal_ds = datasets.get("formal") or {}
    kb_formal_count = kb_formal_ds.get("doc_count", 0)
    emb_formal_count = len(mat_catalog.get("parts") or {})

    kb_archive_ds = datasets.get("archive") or {}
    kb_archive_count = kb_archive_ds.get("doc_count", 0)
    emb_archive_count = sum(1 for k in (mat_catalog.get("subjects") or {}) if k.startswith("fees-history-3.10/"))

    drift_checks = [
        {
            "scope": "商品主数据 (知识库 vs mds_catalog_prepare.CATALOG)",
            "kb_name": kb_catalog_ds.get("name", "商品主数据"),
            "kb_count": kb_catalog_count,
            "workflow_embedded_count": emb_catalog_count,
            "in_sync": kb_catalog_count == emb_catalog_count,
            "catalog_date": prod_catalog.get("date", "-"),
            "kb_updated_at": kb_catalog_ds.get("latest_doc_time") or kb_catalog_ds.get("updated_at")
        },
        {
            "scope": "现行 9.3 收费表 & 10.5 手册 (知识库 vs mds_material_prepare.CATALOG)",
            "kb_name": kb_formal_ds.get("name", "客服正式业务知识"),
            "kb_count": kb_formal_count,
            "workflow_embedded_count": emb_formal_count,
            "in_sync": kb_formal_count == emb_formal_count,
            "catalog_date": mat_catalog.get("presentation", "direct_business_v1"),
            "kb_updated_at": kb_formal_ds.get("latest_doc_time") or kb_formal_ds.get("updated_at")
        },
        {
            "scope": "3.10 历史归档收费表 (知识库 vs mds_material_prepare.subjects)",
            "kb_name": kb_archive_ds.get("name", "客服收费历史归档"),
            "kb_count": kb_archive_count,
            "workflow_embedded_count": emb_archive_count,
            "in_sync": kb_archive_count == emb_archive_count,
            "catalog_date": "3.10归档",
            "kb_updated_at": kb_archive_ds.get("latest_doc_time") or kb_archive_ds.get("updated_at")
        }
    ]

    # Compute composite version fingerprint so any KB or workflow update changes the hash
    fingerprint_src = json.dumps({
        "wf_id": wf.get("id"),
        "wf_updated": wf.get("updated_at"),
        "ds": [(d.get("id"), d.get("doc_count"), d.get("latest_doc_time")) for d in (data.get("datasets") or []) if d]
    }, sort_keys=True)
    version_hash = hashlib.sha256(fingerprint_src.encode("utf-8")).hexdigest()[:12]

    # Summarize dynamic counts for mindmap nodes
    qc_report_ds = datasets.get("qc-report") or {}
    qc_card_ds = datasets.get("qc-card") or {}
    training_ds = datasets.get("training") or {}
    cases_ds = datasets.get("cases") or {}

    # Group product types from prod_catalog
    type_counts = {}
    for entry in (prod_catalog.get("series") or []):
        for t in (entry.get("t") or []):
            type_counts[t] = type_counts.get(t, 0) + 1
    top_product_types = [{"type": k, "count": v} for k, v in sorted(type_counts.items(), key=lambda x: (-x[1], x[0]))]

    # Group formal business objects from mat_catalog
    formal_objects = []
    for obj_key, obj_val in (mat_catalog.get("objects") or {}).items():
        formal_objects.append({
            "key": obj_key,
            "title": obj_val.get("title", obj_key),
            "role": obj_val.get("object_role", ""),
            "parts_count": len(obj_val.get("ordered_part_ids") or []),
            "aliases": obj_val.get("retrieval_aliases") or []
        })

    return {
        "ok": True,
        "synced_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "version_hash": version_hash,
        "app": data.get("app"),
        "workflow": {
            "id": wf.get("id"),
            "version": wf.get("version"),
            "updated_at": wf.get("updated_at"),
            "node_count": len(nodes),
            "edge_count": len(graph.get("edges") or [])
        },
        "drift_checks": drift_checks,
        "kr_bindings": kr_bindings,
        "datasets": list(datasets.values()),
        "live_metrics": {
            "catalog_series_count": kb_catalog_count,
            "catalog_type_count": len(top_product_types),
            "top_product_types": top_product_types,
            "qc_report_doc_count": qc_report_ds.get("doc_count", 0),
            "qc_covered_series": prod_catalog.get("qc_series") or [],
            "qc_card_doc_count": qc_card_ds.get("doc_count", 0),
            "fees_93_doc_count": sum(g["count"] for g in (kb_formal_ds.get("groups") or []) if g.get("category") == "fees-current-9.3"),
            "manual_105_doc_count": sum(g["count"] for g in (kb_formal_ds.get("groups") or []) if g.get("category") == "manual-10.5"),
            "archive_310_doc_count": kb_archive_count,
            "conflicts_count": len(mat_catalog.get("conflicts") or []),
            "retired_count": len(mat_catalog.get("retired") or []),
            "formal_objects": formal_objects,
            "training_doc_count": training_ds.get("doc_count", 0),
            "training_docs": ((training_ds.get("groups") or [{}])[0]).get("sample_items") or [],
            "history_cases_total": cases_ds.get("doc_count", 0),
            "history_cases_groups": cases_ds.get("groups") or []
        }
    }


def get_payload(force=False):
    global _CACHED_PAYLOAD, _LAST_SYNC_TS
    with _CACHE_LOCK:
        if not LIVE:
            return json.loads((ROOT / 'latest_sync.json').read_bytes())
        now = time.time()
        if not force and _CACHED_PAYLOAD is not None and (now - _LAST_SYNC_TS) < 10:
            return _CACHED_PAYLOAD
        payload = build_synced_mindmap_payload()
        _CACHED_PAYLOAD = payload
        _LAST_SYNC_TS = now
        return payload


class DashboardHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get('Host') != HOST:
            return self.send_error(403)
        url = urllib.parse.urlsplit(self.path)
        if url.path in ('/', '/index.html'):
            body = (ROOT / 'index.html').read_bytes()
            if LIVE:
                body = body.replace(b'data-sync="snapshot"', b'data-sync="live"')
            mime = 'text/html'
        elif url.path in ('/api/mindmap-sync', '/api/sync-status'):
            try:
                data = get_payload(force=url.query == 'force=1')
                body = json.dumps(data, ensure_ascii=False).encode()
            except (OSError, ValueError, KeyError, subprocess.SubprocessError):
                return self.send_error(502, 'Unable to read knowledge base')
            mime = 'application/json'
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', mime+'; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--dump-json', action='store_true')
    parser.add_argument('--open', action='store_true')
    args = parser.parse_args()
    if args.dump_json:
        print(json.dumps(get_payload(force=True), ensure_ascii=False))
    else:
        http.server.ThreadingHTTPServer.allow_reuse_address = False
        with http.server.ThreadingHTTPServer(('127.0.0.1', PORT), DashboardHandler) as server:
            print(f'http://{HOST}/')
            if args.open:
                webbrowser.open(f'http://{HOST}/')
            server.serve_forever()
