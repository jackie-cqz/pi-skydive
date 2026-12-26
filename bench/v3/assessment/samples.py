"""Generate a seeded local suite. The run tag isolates stale documents."""

import random
import re


def suite(directory, seed, tag):
    F = directory / "fixtures"
    F.mkdir()

    def stamp(text):
        return re.sub(
            r"Blind(?:Memo|Shelf|Atlas|GoogleChrome|Safari|Code)", lambda m: m[0] + "_" + tag, text
        )

    rnd = random.Random(seed)

    def code():
        return str(rnd.randrange(10000, 99999))

    def put(name, txt):
        (F / stamp(name)).write_text(txt if name.endswith(".pdf") else stamp(txt))

    def pdf(name, pages):
        rows = [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Count 3 /Kids [4 0 R 6 0 R 8 0 R] >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ]
        for j, words in enumerate(pages):
            txt = (
                "BT /F1 28 Tf 55 640 Td "
                + " 0 -60 Td ".join("(" + stamp(s) + ") Tj" for s in words)
                + " ET"
            )
            rows += [
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 780] /Resources << /Font << /F1 3 0 R >> >> /Contents "
                + str(5 + j * 2)
                + " 0 R >>",
                f"<< /Length {len(txt)} >>\nstream\n{txt}\nendstream",
            ]
        s = "%PDF-1.4\n"
        o = []
        for i, a in enumerate(rows):
            o.append(len(s))
            s += f"{i + 1} 0 obj\n{a}\nendobj\n"
        pos = len(s)
        s += (
            "xref\n0 10\n0000000000 65535 f \n"
            + "".join(f"{n:010} 00000 n \n" for n in o)
            + "trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n"
            + str(pos)
            + "\n%%EOF\n"
        )
        put(name, s)

    apps = {}
    a = None

    def begin(key, bundle, names, launch, fixture=None):
        nonlocal a
        a = apps[key] = dict(
            key=key,
            bundle=bundle,
            names=names.split("|"),
            fixture=stamp(fixture) if fixture else None,
            rows=[],
            vocab=[],
        )
        task("activate", launch)

    def task(kind, prompt, answers="", target="", value=""):
        row = dict(
            kind=kind,
            userText=stamp(prompt),
            answers=stamp(answers).split("|") if answers else [],
            target=stamp(target),
            value=stamp(value),
        )
        a["rows"].append(row)

    def words(*s):
        a["vocab"].extend(map(stamp, s))

    def web(key, app, bundle, ids):
        t, img, mark, receipt = ids
        doc = "Blind" + app.replace(" ", "")
        file = doc + ".html"
        n = code()
        m = code()
        v = code()
        begin(
            key,
            bundle,
            app + ("|Chrome|谷歌浏览器" if key == "chrome" else "|Safari浏览器"),
            "把 " + app + " 切到前台。",
            file,
        )
        grp = "山谷" if key == "safari" else "渡口"
        alt = "青松" if key == "safari" else "晨光"
        words(
            doc,
            file,
            grp,
            alt,
            t,
            img,
            mark,
            receipt,
            "试验台",
            "等待",
            "已勾选",
            "已填写",
            "分区",
            "批次",
            n,
            m,
            v,
            "代码",
            "许可",
            "已点亮",
        )
        put(
            file,
            f'''<!doctype html><html lang="zh"><meta charset="utf-8"><title>{doc}</title><style>body{{font:25px system-ui;max-width:670px;margin:48px auto}}input,button{{font:inherit;margin:12px;padding:8px}}input[type=checkbox]{{width:24px;height:24px}}</style><h1>{doc}</h1><p>{grp} 批次 {n}</p><p>{alt} 批次 {m}</p>
     <button onclick="document.getElementById('res').innerText='{receipt} {v}';resetLater()">{t}</button><p id="res">等待</p>
     <label><input type="checkbox" aria-label="{img}" onchange="document.getElementById('opt').innerText=this.checked?'已勾选':'等待';resetLater()">{img}</label><output id="opt">等待</output><p><label>{mark}<input type="text" aria-label="{mark}" oninput="document.getElementById('echo').innerText=this.value;resetLater()"></label></p><output id="echo"></output>
     <script>let timer;function resetLater(){{clearTimeout(timer);timer=setTimeout(()=>{{document.querySelectorAll("input").forEach(i=>{{i.checked=false;i.value=""}});document.querySelectorAll("output").forEach(o=>o.innerText="");document.getElementById("res").innerText="等待"}},30000)}}</script></html>''',
        )
        task("read", f"在 {app} 的 {doc} 测试页中，{grp}的批次号是多少？只回答数字。", n)
        task("button", f"在 {app} 的 {doc} 页面点一下“{t}”，告诉我显示的{receipt}。", v, t)
        task("checkbox", f"在 {app} 的 {doc} 页面勾选“{img}”并核对。", "已勾选", img)
        task("edit", f"在 {app} 的 {doc} 页面，把“{mark}”填成「{alt}」，核对后停止。", alt, mark, alt)

    begin("finder", "com.apple.finder", "访达|Finder", "请打开访达，让它在前台。", "BlindShelf")
    shelf = F / stamp("BlindShelf")
    shelf.mkdir(exist_ok=True)
    n, m = code(), code()
    files = ["Lime-" + n + ".txt", "Cloud-" + m + ".txt", "Beacon.txt", "Orchid.txt", "River.txt"]
    for f in files:
        (shelf / f).write_text("Synthetic sample")
    words("Lime", "Cloud", "txt", n, m, "BlindShelf", *files, *[x[:-4] for x in files])
    task("read", "在访达的 BlindShelf 文件夹里找以 Lime 开头的文件，告诉我文件名里的五位数字。", n)
    task("read", "看一下访达的 BlindShelf 文件夹，文件名以 Cloud 开头的那一个编号是什么？", m)
    task("select", "在访达的 BlindShelf 中单击选中 Beacon.txt，保持文件关闭。", "", "Beacon")
    task("select", "把访达 BlindShelf 里的 Orchid.txt 选中，保持文件关闭。", "", "Orchid")
    begin("preview", "com.apple.Preview", "预览|Preview", "切换到预览应用。", "BlindAtlas.pdf")
    n, m, k, u = code(), code(), code(), code()
    pdf(
        "BlindAtlas.pdf",
        [
            ["BlindAtlas", "Port " + n, "Tide " + m],
            ["BlindAtlas", "Island " + k],
            ["BlindAtlas", "Stream " + u],
        ],
    )
    words(
        "BlindAtlas",
        "BlindAtlas.pdf",
        "Port",
        "Tide",
        "Island",
        "Stream",
        n,
        m,
        k,
        u,
        "下一页",
        "上一页",
        "Next Page",
        "Previous Page",
        "Page",
        "页",
    )
    task("read", "预览的 BlindAtlas.pdf 第一页中 Port 后面的编号是多少？", n)
    task("read", "请从预览里的 BlindAtlas.pdf 首页读出 Tide 的五位数。", m)
    task("page", "在预览的 BlindAtlas.pdf 中翻到第二页，告诉我 Island 的编号。", k, "下一页")
    task("page", "在预览的 BlindAtlas.pdf 翻到末页，读出 Stream 后的编号。", u, "下一页")
    web("safari", "Safari", "com.apple.Safari", ["点亮琥珀", "图例", "分区", "回执"])
    web("chrome", "Google Chrome", "com.google.Chrome", ["查看灯塔", "网格", "标签", "凭条"])
    begin(
        "code",
        "com.microsoft.VSCode",
        "Visual Studio Code|VS Code|Code|VSCode",
        "请把 Visual Studio Code 带到前台。",
        "BlindCode.txt",
    )
    n, m, k = code(), code(), code()
    put("BlindCode.txt", f"BlindCode\nDawn = {n}\nDune = {m}\nElm = {k}\n")
    words(
        "BlindCode",
        "BlindCode.txt",
        "Dawn",
        "Dune",
        "Elm",
        n,
        m,
        k,
        "资源管理器",
        "Explorer",
        "Search",
        "搜索",
        "编辑器",
        "Editor",
        "查找",
        "Find",
    )
    task("read", "在 VS Code 当前打开的 BlindCode.txt 中，Dune 等于多少？", m)
    task("read", "请看 Visual Studio Code 的 BlindCode.txt，依次报出 Dawn 和 Elm 两项的值。", n + "|" + k)
    task("focus", "在 VS Code 的 BlindCode.txt 里打开编辑器查找栏，停在查找输入框。", "查找|Find", "查找")
    task(
        "control",
        "在 Visual Studio Code 找到资源管理器入口，只回答它在界面上显示的名称。",
        "Explorer|资源管理器",
    )
    begin("notes", "com.apple.Notes", "备忘录|Notes", "把备忘录切换到前台。")
    words(
        "备忘录",
        "Notes",
        "搜索",
        "Search",
        "新建备忘录",
        "新建",
        "创建备忘录",
        "New Note",
        "撰写新备忘录",
        "文件夹",
        "Folders",
        "显示文件夹",
        "隐藏文件夹",
        "Show Folders",
        "Hide Folders",
        "附件",
        "Attachments",
        "附件浏览器",
        "显示附件浏览器",
        "按列表查看",
        "按画廊查看",
        "画廊",
        "列表",
        "Gallery",
        "List",
    )
    task("control", "只查看备忘录工具栏，告诉我搜索控件的实际名称。", "搜索|Search")
    task(
        "control",
        "备忘录中创建一条新笔记的按钮叫什么？只读名称，不要点击。",
        "新建备忘录|创建备忘录|New Note|撰写新备忘录|新建",
    )
    task(
        "control",
        "查看备忘录工具栏里与文件夹相关的控件，告诉我它的原名，不改内容。",
        "显示文件夹|隐藏文件夹|Show Folders|Hide Folders|文件夹|Folders",
    )
    task("focus", "在备忘录中聚焦搜索框，保持内容原样。", "搜索|Search", "搜索")
    begin("cal", "com.apple.iCal", "日历|Calendar", "把日历应用打开并切换到前台。")
    words(
        "日",
        "周",
        "月",
        "年",
        "天",
        "今天",
        "Day",
        "Week",
        "Month",
        "Year",
        "Today",
        "日历",
        "Calendar",
        "按日",
        "按周",
        "按月",
        "按年",
        "月视图",
        "周视图",
        "日视图",
        "年视图",
        "搜索",
        "Search",
        "Calendars",
    )
    task("control", "日历里返回今天的按钮显示什么文字？只读回答。", "今天|Today")
    task("views", "查看日历工具栏，逐个列出日、周、月、年这四个视图入口的实际名称。", "日|周|月|年")
    task("calendar", "把日历切换到周视图。", "周|Week", "周")
    task("calendar", "将日历改成月视图。", "月|Month", "月")
    begin("wx", "com.tencent.xinWeChat", "微信|WeChat", "打开微信，切到前台。")

    words("搜索", "Search", "聊天", "Chats", "通讯录", "Contacts", "收藏", "Favorites")
    for control in ["搜索|Search", "聊天|Chats", "通讯录|Contacts", "收藏|Favorites"]:
        task("control", f"只查看微信主窗口，{control.split('|')[0]}入口在界面上叫什么？不要点击。", control)
    begin(
        "music",
        "com.netease.163music",
        "网易云音乐|网易云|NeteaseMusic|NetEase Music",
        "请切到网易云音乐。",
    )
    words(
        "搜索",
        "Search",
        "推荐",
        "发现音乐",
        "推荐音乐",
        "Discover",
        "每日推荐",
        "私人漫游",
        "歌单",
        "Playlists",
        "排行榜",
        "Charts",
    )
    for control in ["搜索|Search", "发现音乐|推荐|推荐音乐|Discover", "歌单|Playlists", "排行榜|Charts"]:
        task(
            "control", f"只查看网易云音乐，告诉我{control.split('|')[0]}入口的实际名称。不要点击。", control
        )
    begin("text", "com.apple.TextEdit", "文本编辑|TextEdit", "把文本编辑应用切到前台。", "BlindMemo.txt")
    n, m, k = code(), code(), code()
    body = f"BlindMemo\nIndigo {n}\nOlive {m}\nMaple {k}"
    put("BlindMemo.txt", body)
    words(
        "A",
        "B",
        "BlindMemo",
        "BlindMemo.txt",
        "Indigo",
        "Olive",
        "Maple",
        n,
        m,
        k,
        "BlindMemo A",
        "BlindMemo B",
        "查找",
        "Find",
        "搜索",
        "Search",
        "文本",
        "正文",
        "Text",
        "Text Area",
    )
    task("read", "请从文本编辑的 BlindMemo.txt 读出 Olive 的编号。", m)
    task("read", "文本编辑的 BlindMemo.txt 中，Maple 和 Indigo 两项各是多少？按这个顺序回答。", k + "|" + n)
    for suffix in ["A", "B"]:
        end = body.replace("BlindMemo", "BlindMemo " + suffix).replace("\n", " ")
        words(end)
        task(
            "replace",
            f"在文本编辑的临时文件 BlindMemo.txt 中，将全文替换为「{end}」，核对后停止。",
            end,
            "BlindMemo",
            end,
        )
    return apps
