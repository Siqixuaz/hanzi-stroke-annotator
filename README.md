# 汉字轨迹人工标记

用人工方式将笔画归入各个字组。网页可以直接打开，也可以发布到 GitHub Pages。笔迹只在当前浏览器处理，网页没有后台或网络上传功能。

## 标记步骤

1. 打开 index.html，导入或拖入一份或多份 JSON、WPTT 文件。通过顶部下拉框切换文件。
2. 点击笔画，或拖动鼠标框选。按住 Shift 可以继续加选，也可以在右侧输入笔号，例如 1–3, 7。笔号从 1 开始，沿用原始书写顺序。
3. 点击「将选笔设为一组」。文字可以留空。一个字可以包含时间上不相邻的笔画，同一笔只能归入一个字组。
4. 点击右侧已有字组即可定位和重新选笔。修改选笔或文字后，点击「更新选中组」。删除字组会释放它包含的笔画。选笔后可以按空格保存新字组或更新当前字组，按 Ctrl+Z 撤销上一次分组修改。在输入框中保留文字编辑快捷键。
5. 带参考转写的 WPTT 文件在分组完成后会自动填入文字。每个字组必须属于同一参考行，每行的字组数要与参考字符数一致。行内按各字组第一笔的笔号对应参考字符，转写中的标点和阿拉伯数字照录。已有的手填文字会保留。调整分组后暂时无法对齐时，自动文字会清空，重新对齐后再填入。
6. 也可以在「整句标注」粘贴句子，点击「按字组填入」，按右侧列表顺序一次填入或替换所有字组文字。空格和换行不计，标点各占一组。字符数与字组数相同才可填入，整次修改可以一起撤销。
7. 下载本页 JSON，或下载包含所有导入文件的数据集 ZIP。可保存未完成的标记，重新导入标记 JSON 继续。刷新或关页前请下载，网页没有跨会话草稿。WPTT 如带原始行级转写，可在画布上方定位参考行。

## 文件兼容性

- 支持采集网页的 strokes JSON、按笔分组的 wordPoints 和带抬落笔事件的 points 点流，以及裸 strokes / points 数组。带有 recover_live 边界策略的历史点流沿用篇章评价 5.0 的组笔规则。只含重心、字图或渲染轮廓的文件缺少可标记的原始笔画。
- 支持项目中 CASIA-OLHWDB 2.0、2.1、2.2 的单页 WPTT（GB 编码、2 字节标签、short 坐标）。保留原始坐标和笔画顺序。
- 下载生成独立的 .marked.json。对象型 JSON 只新增或更新顶层的 manual_character_annotation 字段。裸数组放进对应的 strokes 或 points 对象。WPTT 以原始二进制的 Base64 和 format 为 wptt 的对象封装在 JSON 中，沿用篇章评价 5.0 的输入格式。
- 数据集 ZIP 的 original/ 内是逐字节保留的导入文件，annotated/ 内是各自的标记副本。两边用相同的编号子目录配对。只认二进制 WPTT 或裸数组的旧工具可继续读取 original/。
- 标记字段的 version 为 1，strokeIndexBase 为 0，strokeCount 为用于索引的笔画总数。groups 下每组含 label 及 strokeIndices。未被引用的笔画表示尚未标记。文件内索引从 0 开始，界面笔号从 1 开始。

## Windows 查看器

双击本目录的 InkAnnotationViewer.exe，打开原始 JSON、原始 WPTT 或标记后的 .marked.json。可以查看整页、选中一个字组并放大，也可以显示笔号。ZIP 下载后先解压再打开其中的文件。

查看器使用 Windows .NET Framework 4.x，不依赖 Python、Node.js 或网络，以只读方式显示笔迹。

## 发布到 GitHub Pages

将 index.html、style.css、ink-files.js、app.js 和 .nojekyll 放到 GitHub Pages 发布目录。双击本地的 index.html 也能使用同一个网页。

在独立仓库中可以把这几个文件放在根目录，然后在仓库的 **Settings → Pages** 选择 **Deploy from a branch**，指定发布分支和 **/(root)**。如果仓库已用根目录发布其他页面，可在该发布目录内另建一个 manual-annotation/ 子目录，保留原站入口，再访问站点下的 /manual-annotation/。同样适用于通过 /docs 发布的站点。

只发布网页文件即可。真实笔迹样本、标记输出和下载的 ZIP 不属于网页发布文件。

[GitHub Pages 官方发布设置](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## 验证

在本目录运行 node --test tests/format.test.js。测试使用当前项目里的历史 JSON 与 CASIA WPTT，不会修改样本。
