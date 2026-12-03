# -*- coding: utf-8 -*-
"""把 dats/暗夜刀锋官方核心剧本卡 的 xlsx 解析为模板，写入模板库节点下。

用法：先停掉 GM工具 应用，再运行本脚本。会自动备份 gm.db。
"""
import json
import os
import re
import sqlite3
import sys
import uuid

import openpyxl

BASE = os.path.dirname(os.path.abspath(__file__))
DAT_DIR = os.path.join(BASE, "..", "dats", "暗夜刀锋官方核心剧本卡")
DB_PATH = os.environ.get("GM_DB", os.path.expanduser(r"~\AppData\Roaming\com.gmtools.app\gm.db"))

GLYPHS = set("◎◉●○◇◆▲△/")


def cells_of(ws):
    rows = {}
    for row in ws.iter_rows():
        for c in row:
            if c.value is not None and str(c.value).strip():
                m = re.match(r"([A-Z]+)(\d+)", c.coordinate)
                if m:
                    rows.setdefault(int(m.group(2)), {})[m.group(1)] = str(c.value).strip()
    return rows


def parse_character(path):
    """角色卡：基础信息 + 行动等级(◉计数) + 特殊能力 + 物品 + 亲朋/宿敌"""
    ws = openpyxl.load_workbook(path)["角色卡"]
    rows = cells_of(ws)
    name = rows.get(2, {}).get("AF", "")
    desc = rows.get(4, {}).get("AK", "")
    # 行动行号固定（官方表格布局一致）；洞察/勇猛/决心为派生属性（= 下属行动 ≥1 的数量），xlsx 中是公式格
    ATTR_ROWS = {
        10: "狩猎", 11: "研究", 12: "审视", 13: "操作",
        16: "灵巧", 17: "潜行", 18: "斗殴", 19: "破坏",
        22: "同调", 23: "命令", 24: "交结", 25: "动摇",
    }
    actions = {}
    for r, fallback in ATTR_ROWS.items():
        row = rows.get(r, {})
        rank = sum(1 for col in ("U", "W", "Y", "AA") if row.get(col) == "◉")
        actions[r] = rank
    abilities = []
    for r in sorted(rows):
        row = rows[r]
        if "AG" in row and "AI" in row:
            abilities.append((row["AG"], row["AI"]))
    items = []
    for r in sorted(rows):
        row = rows[r]
        if "E" in row and "N" in row and row["E"] not in GLYPHS:
            uses = row["N"] if row["N"] not in GLYPHS else ""
            items.append(f"{row['E']}（消耗 {uses}）" if uses else row["E"])
    allies = [rows[r]["AZ"] for r in sorted(rows) if "AZ" in rows[r] and rows[r]["AZ"] not in GLYPHS]
    rivals = [rows[r]["BU"] for r in sorted(rows) if "BU" in rows[r] and rows[r]["BU"] not in GLYPHS]
    return {
        "name": name, "desc": desc, "actions": actions, "abilities": abilities,
        "items": items, "allies": allies, "rivals": rivals,
    }


def parse_faction(path):
    """集团卡：与空白卡做差集，收集集团专属内容"""
    wb = openpyxl.load_workbook(path)
    sheet = wb.sheetnames[0]
    blank_wb = openpyxl.load_workbook(os.path.join(DAT_DIR, "暗夜刀锋空白集团剧本(v1.0).xlsx"))
    blank = cells_of(blank_wb[blank_wb.sheetnames[0]])
    rows = cells_of(wb[sheet])
    name = rows.get(2, {}).get("AP", "")
    desc = rows.get(4, {}).get("AU", "")
    trigger = rows.get(5, {}).get("AA", "")
    rivals = [rows[r]["BJ"] for r in sorted(rows) if "BJ" in rows[r] and rows[r]["BJ"] not in GLYPHS]
    abilities = []
    upgrades = []
    for r in sorted(rows):
        row = rows[r]
        if "AQ" in row and "AS" in row and row["AQ"] not in GLYPHS:
            abilities.append((row["AQ"], row["AS"]))
        for col in ("B", "H", "N", "T", "Z", "AA", "AF", "AQ", "C", "I", "O", "U", "AG", "AH", "AL", "AM"):
            v = row.get(col)
            if v and v not in GLYPHS and blank.get(f"{col}{r}") != v and len(v) >= 3 and v != name:
                upgrades.append(v)
    return {
        "name": name, "desc": desc, "trigger": trigger, "rivals": rivals,
        "abilities": abilities, "upgrades": sorted(set(upgrades)),
    }


def md_list(pairs):
    return "\n".join(f"- **{n}**：{d}" for n, d in pairs) if pairs else "（暂无）"


def char_components(p):
    def comp(cid, type_, label, span, **kw):
        c = {"id": cid, "type": type_, "label": label, "span": span}
        c.update(kw)
        return c

    def wrap(cid, label, kids):
        return {"id": cid, "type": "group", "label": label, "span": 12, "children": kids}

    ORIGINS = ["阿克洛斯", "斯科夫兰", "赛维洛斯", "泰彻洛斯", "伊鲁维亚", "匕首群岛"]
    VICES = ["狂信", "赌博", "奢侈", "义务", "享乐", "麻木", "怪诞"]
    BACKGROUNDS = ["知识分子", "劳工", "执法者", "生意人", "军队", "贵族", "黑社会"]
    g1 = [
        comp("name", "text", "姓名", 4, default=p["name"] or "", required=True),
        comp("nick", "text", "绰号", 4),
        comp("origin", "dropdown", "出身", 4, options=ORIGINS),
        comp("faction", "text", "集团", 4),
        comp("vice", "dropdown", "恶欲", 4, options=VICES),
        comp("background", "dropdown", "经历", 4, options=BACKGROUNDS),
        comp("look", "markdown", "外貌", 12),
        comp("viceDetail", "markdown", "恶欲详情/满足者", 12),
        comp("bgDetail", "markdown", "经历描述", 12),
    ]
    # 三大属性组：等级为派生值（下属行动 ≥1 的数量自动计算），不占数据
    ACTION_GROUPS = [
        ("insight", "洞察", [("at1", "狩猎", 10), ("at2", "研究", 11), ("at3", "审视", 12), ("at4", "操作", 13)]),
        ("prowess", "勇猛", [("at6", "灵巧", 16), ("at7", "潜行", 17), ("at8", "斗殴", 18), ("at9", "破坏", 19)]),
        ("resolve", "决心", [("at11", "同调", 22), ("at12", "命令", 23), ("at13", "交结", 24), ("at14", "动摇", 25)]),
    ]
    g2 = []
    for gid, glabel, acts in ACTION_GROUPS:
        kids = [
            comp(f"rank_{gid}", "derived", "等级", 3,
                 derive={"sources": [a[0] for a in acts], "threshold": 1}),
        ]
        for aid, aname, arow in acts:
            kids.append(comp(aid, "number", aname, 2, default=p["actions"].get(arow, 0),
                             min=0, max=4, display="circle", glyphMax=10))
        g2.append(wrap(gid, glabel, kids))
    g3 = [
        comp("stress", "number", "压力", 3, default=0),
        comp("harm", "number", "伤害", 3, default=0),
        comp("extraStress", "number", "额外压力", 3, default=0),
        comp("trauma", "text", "创伤", 3),
        comp("armor", "text", "护甲使用", 6),
        comp("healing", "text", "治疗效果", 6),
    ]
    g4 = [
        comp("coins", "number", "硬币", 3, default=0),
        comp("bookExp", "number", "剧本经验", 3, default=0),
        comp("clock", "number", "进度钟", 3, default=0),
        comp("load", "number", "负载", 3, default=0),
        comp("expTrigger", "markdown", "经验触发器", 12,
             default="在游戏结束时检查触发条目标记经验；剧本特定触发器见下方。"),
    ]
    body = [
        comp("abilities", "markdown", "特殊能力", 12, default=md_list(p["abilities"])),
        comp("items", "markdown", "已携带物品", 12, default="\n".join(p["items"]) or "（空）"),
        comp("notes", "markdown", "笔记", 12),
    ]
    g5 = [
        comp("allies", "markdown", "亲朋", 6, default="\n".join(p["allies"]) or "（空）"),
        comp("rivals", "markdown", "宿敌", 6, default="\n".join(p["rivals"]) or "（空）"),
    ]

    return [
        wrap("basic", "基本信息", g1),
        wrap("attrs", "属性", g2),
        wrap("status", "状态", g3),
        wrap("progress", "进度与经验", g4),
        *body,
        wrap("relations", "关系", g5),
    ]


def faction_components(p):
    def comp(cid, type_, label, span, **kw):
        c = {"id": cid, "type": type_, "label": label, "span": span}
        c.update(kw)
        return c

    g1 = [
        comp("name", "text", "集团名", 6, default=p["name"] or "", required=True),
        comp("desc", "text", "描述", 6, default=p["desc"]),
        comp("renown", "text", "著称", 6),
        comp("lair", "text", "巢穴", 6),
        comp("tier", "number", "层级", 3, default=0),
        comp("hold", "text", "权势", 3),
        comp("fame", "number", "声名", 3, default=0),
        comp("heat", "number", "罪熵", 3, default=0),
        comp("coins", "number", "硬币", 3, default=0),
        comp("vault", "number", "金库", 3, default=0),
        comp("wanted", "number", "通缉等级", 3, default=0),
        comp("hobby", "markdown", "偏好活动", 12),
    ]
    body = [
        comp("trigger", "markdown", "经验触发器", 12, default=p["trigger"]),
        comp("abilities", "markdown", "特殊能力", 12, default=md_list(p["abilities"])),
        comp("upgrades", "markdown", "集团强化（巢穴/训练/麾下）", 12,
             default="\n".join(f"- {u}" for u in p["upgrades"]) or "（暂无）"),
        comp("rivals", "markdown", "敌对势力", 12, default="\n".join(p["rivals"]) or "（空）"),
        comp("notes", "markdown", "笔记", 12),
    ]
    g2 = [
        comp("weaken", "number", "护甲·削弱", 3, default=0),
        comp("damage", "number", "护甲·损伤", 3, default=0),
        comp("broken", "number", "护甲·残缺", 3, default=0),
        comp("ruin", "number", "护甲·覆灭", 3, default=0),
    ]

    def wrap(cid, label, kids):
        return {"id": cid, "type": "group", "label": label, "span": 12, "children": kids}

    return [wrap("basic", "基本信息", g1), *body, wrap("armor", "集团护甲", g2)]


def main():
    files = sorted(os.listdir(DAT_DIR))
    char_files = [f for f in files if "角色剧本" in f and "空白" not in f]
    faction_files = [f for f in files if "集团剧本" in f and "空白" not in f]
    blank_char = [f for f in files if "空白角色" in f][0]
    blank_fac = [f for f in files if "空白集团" in f][0]

    templates = []  # (名称, 主题, 尺寸, components)
    bp = parse_character(os.path.join(DAT_DIR, blank_char))
    templates.append(("空白角色剧本", "cream", "npc", char_components(bp)))
    bf = parse_faction(os.path.join(DAT_DIR, blank_fac))
    templates.append(("空白集团剧本", "dark", "npc", faction_components(bf)))
    for f in char_files:
        p = parse_character(os.path.join(DAT_DIR, f))
        name = f.replace("暗夜刀锋角色剧本-", "").replace(".xlsx", "")
        templates.append((f"角色剧本·{name}", "cream", "wide", char_components(p)))
    for f in faction_files:
        p = parse_faction(os.path.join(DAT_DIR, f))
        name = f.replace("暗夜刀锋集团剧本-", "").replace(".xlsx", "")
        templates.append((f"集团剧本·{name}", "dark", "wide", faction_components(p)))

    # 入库
    db = sqlite3.connect(DB_PATH)
    lib_id, lib_name, lib_parent = db.execute(
        "SELECT id, name, parent_id FROM node WHERE type='tplLib' AND name LIKE '%暗夜刀锋%'"
    ).fetchone() or (None, None, None)
    if not lib_id:
        lib_id, lib_name, lib_parent = db.execute(
            "SELECT id, name, parent_id FROM node WHERE type='tplLib' LIMIT 1"
        ).fetchone()
    rule_id = None
    cur = lib_parent
    while cur:
        t, p = db.execute("SELECT type, parent_id FROM node WHERE id=?", (cur,)).fetchone()
        if t == "label":
            rule_id = cur
            break
        cur = p
    max_order = db.execute(
        "SELECT COALESCE(MAX(sort_order), 0) FROM node WHERE parent_id=?", (lib_id,)
    ).fetchone()[0]
    ts = int(__import__("time").time() * 1000)

    added = []
    for i, (name, theme, size, comps) in enumerate(templates):
        nid = str(uuid.uuid4())
        db.execute(
            "INSERT INTO node (id, parent_id, type, name, sort_order, created_at, updated_at)"
            " VALUES (?, ?, 'template', ?, ?, ?, ?)",
            (nid, lib_id, name, max_order + 1000 + i * 1000, ts, ts),
        )
        db.execute(
            "INSERT INTO template (node_id, rule_id, size, theme, components, auto_height, updated_at)"
            " VALUES (?, ?, ?, ?, ?, 1, ?)",
            (nid, rule_id, size, theme, json.dumps(comps, ensure_ascii=False), ts),
        )
        added.append(name)

    db.commit()
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    print(f"已向模板库「{lib_name}」添加 {len(added)} 个模板:")
    for n in added:
        print(" -", n)


if __name__ == "__main__":
    main()
