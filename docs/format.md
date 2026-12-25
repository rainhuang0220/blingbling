# blingbling 题库格式 · Question file formats

从 [Word](../examples/sample.docx)、[Excel](../examples/sample.xlsx)、[纯文本](../examples/sample.txt)、[CSV](../examples/sample.csv) 或 [JSON](../examples/sample.json) 任选一份模板。五份模板包含相同的四道原创题。Word 和 Excel 请直接导入文件，其他格式可用 UTF-8 保存或直接粘贴。导入前会检查整份题库。若提示有误，按行号或题号修正原文后重新导入。

Start with the [Word](../examples/sample.docx), [Excel](../examples/sample.xlsx), [text](../examples/sample.txt), [CSV](../examples/sample.csv) or [JSON](../examples/sample.json) template. All five contain the same four original questions. Import Word and Excel files directly. For other formats, save as UTF-8 or paste the contents. If validation fails, correct the reported line or question and import again.

## Word 和 Excel · Word and Excel

- **Word (`.docx`)** 按下方纯文本格式，每个字段和选项各写一段。手动输入 `A.`、`B.` 等字母，避开自动编号。答案后可接翻译、解析等带标签的段落。也可用一张带 CSV 表头的表格，正文中不要再放其他文字或嵌套表格。
- **Word (`.docx`)** Use the plain text format below, with one paragraph per field or choice. Type choice letters such as `A.` and `B.` manually. Labeled translations and explanations may follow the answer. Alternatively, use a single table with CSV headers, without surrounding text or nested tables.
- **Excel (`.xlsx`)** 仅读取首张工作表。第一行用 CSV 列名，每行一道题。请勿合并单元格。导入前将公式粘贴为值，并修复错误单元格。要保留前导零或日期写法，请将单元格预设为文本。
- **Excel (`.xlsx`)** Only the first worksheet is read. Use CSV headers in row one and one question per row. Keep cells unmerged, paste formulas as values and fix cell errors before import. Format cells as text before entering dates or numbers with leading zeros.

浏览器在本机提取文字，图片和扫描页不会转成题目。请使用未加密的标准 Office 文件。每个文件最多 10 MiB，读取的 XML 解压后合计最多 16 MiB，转换出的文本最多 5 MiB。表格最多 32 列、5,000 行（含表头）。若浏览器不支持解压，请另存为 TXT 或 CSV。

The browser extracts text locally. Images and scans are skipped. Use standard, unencrypted Office files up to 10 MiB. The importer allows 16 MiB of decompressed XML and 5 MiB of converted text. Tables can have up to 32 columns and 5,000 rows including the header. If the browser cannot decompress the file, save it as TXT or CSV.

## 纯文本 · Plain text

每题之间留一空行。题干、每个选项、答案和解析各占一行。英文与中文字段可以混用。选项从 A 开始连续编号。若题干以类似选项的文字开头，请用 `Question:` 或 `题目：` 标明题干。

Leave one blank line between questions. Put the prompt, each choice, the answer and the explanation on separate lines. You can mix English and Chinese labels. Start choices at A and use consecutive letters. Use `Question:` or `题目：` when a prompt could be mistaken for a choice.

```text
Which word means “fast”?
A. Quick
B. Quiet
Answer: A
翻译：哪个单词表示“快速的”？

题型：判断题
A week has eight days.
答案：错误

Type: fill
One, two, ____.
Answer: three
Aliases: Three | THREE

题型：匹配题
题目：Match each word with its meaning.
左列：Sun | Moon
A. 月亮
B. 太阳
答案：B A
```

可以省略题型。有左列时按匹配题处理，有选项时按单选题处理，带 `____`、空括号或 `□` 的题干按填空题处理，其余题目需要判断答案。填空题的题干没有空格标记时，请写 `Type: fill`。答案之后的下一题若带编号或明确的题目标记，也可自动分题。

The type can be inferred. A left column indicates matching, choices indicate a single-answer question, and a prompt containing `____`, empty parentheses or `□` indicates a blank. Other prompts need a true/false answer. Use `Type: fill` when the prompt has no blank marker. A numbered or explicitly labeled question following an answer also starts a new block.

## CSV 表格 · CSV tables

首行写列名，每行一道题。只有题干和答案列始终必填。按题型添加选项或左列。每一行都需保留与表头相同数量的单元格。支持中英文列名，英文列名不区分大小写。每一道题都可以有自己的章节。

Use a header row and one question per record. The question and answer columns are always required. Add choices or a left column as needed. Each record must contain the same number of cells as the header. Chinese and English headers can be mixed. English headers are case-insensitive.

```csv
题型,章节,题目,A,B,答案,翻译
单选题,Words,Which word means fast?,Quick,Quiet,A,哪个单词表示快速？
判断题,Words,A week has eight days.,,,False,一周有八天。
填空题,Numbers,"One, two, ____.",,,three,一二三的三
```

- 单元格中有英文逗号、双引号或换行时，用英文双引号包住整个单元格。内部双引号写成 `""`。
- Quote cells containing commas, double quotes or line breaks. Double each quote inside a quoted cell.
- 左列、译文列表、其他答案用 `|` 分隔。选项可逐列填写，也可用单个 `options` 列并以 `|` 分隔。两种方式请勿在同一题混用。
- Separate left-column entries, translations and aliases with `|`. Use lettered choice columns or a single `options` column with `|` separators. Choose one layout per question.
- 列表项本身含有竖线时，请使用 JSON 数组。表格软件可能将以等号开头的文本识别为公式，编辑此类内容前请将单元格设为纯文本。
- Use JSON arrays for entries containing literal vertical bars. Set spreadsheet cells to plain text before editing content that a spreadsheet might interpret as a formula.

## JSON 与字段 · JSON and fields

JSON 支持题目数组或包含 `questions` 数组的对象。对象可带 `title`。未指定标题时，使用文件名去掉扩展名。直接粘贴时默认使用“自定义题库”。JSON 用下表中的英文字段名和数组类型，中文列名适用于 CSV 和纯文本。

A JSON file can be an array of questions or an object containing a `questions` array and an optional `title`. Without a title, the importer uses the file name without the extension or defaults to “自定义题库” for pasted text. JSON uses the exact English keys below and arrays for list fields. Chinese labels are for CSV and plain text.

```json
{
  "title": "Words",
  "questions": [
    {
      "type": "mcq",
      "chapter": "Adjectives",
      "question": "Which word means fast?",
      "options": ["Quick", "Quiet"],
      "answer": "A",
      "translation": "哪个单词表示快速？",
      "optionTranslations": ["快速的", "安静的"]
    }
  ]
}
```

| JSON / CSV | 中文列名 | 用法 · Meaning |
| --- | --- | --- |
| `type` | 题型 | `mcq` 单选、`tf` 判断、`fill` 填空、`match` 匹配 |
| `chapter` | 章节 | 章节名称 · Section name |
| `question` | 题目、题干 | 必填 · Required prompt |
| `options` | 选项、右列 | JSON 字符串数组 · JSON array of strings |
| `A` … `F` | 选项A … 选项F | 表格分列 · Separate columns in CSV |
| `answer` | 答案 | 必填，见下表 · Required, see rules below |
| `left` | 左列 | 匹配项数组 · Ordered matching prompts |
| `translation` | 翻译 | 题干译文 · Prompt translation |
| `optionTranslations` | 选项翻译 | 每个选项的译文 · One translation per choice |
| `leftTranslations` | 左列翻译 | 每个左列项的译文 · One translation per left entry |
| `explanation` | 解析 | 简要说明 · Answer explanation |
| `aliases` | 其他答案、别名 | 填空题接受的其他拼写 · Alternative fill-in answers |

| 题型 · Type | 规则 · Rules | JSON 答案 · Answer |
| --- | --- | --- |
| 单选 · Single answer | 2–4 个不同选项，只选一个 · Choose one of 2–4 distinct options | `"B"` |
| 判断 · True/false | 无选项，文本可写正确或错误 · Omit choices, use True or False in text | `true` 或 `false` |
| 填空 · Fill in the blank | 无选项，答案为非空字符串 · Omit choices, supply a nonempty string | `"three"` |
| 匹配 · Matching | 每列 2–6 项，按左列顺序写右列字母，各使用一次 · Pair 2–6 items one-to-one, in left-column order | `["C","A","B"]` |

## 限制与程序接口 · Limits and API

单个文本文件不超过 5 MiB，最多 5,000 道题。题库标题最多 256 个字符，章节最多 200 个字符。题干、翻译、解析各最多 12,000 个字符。每个选项、答案、列表项最多 2,000 个字符。填空题最多 32 个其他答案。CSV 最多 32 列。

A text import is limited to 5 MiB and 5,000 questions. Titles allow 256 characters and chapter names allow 200. Prompts, translations and explanations allow 12,000 characters each. Each choice, answer or list item allows 2,000 characters. Fill-in questions accept up to 32 aliases. CSV supports up to 32 columns.

```js
const deck = DeckIO.parse(text, fileName)
const fromObject = DeckIO.normalize({ title, questions }, fallbackTitle)
const json = JSON.stringify(deck)
```

浏览器中加载 `src/office.js` 后可先转换 Word 和 Excel 文件，再交给同一个解析器。

In a browser, load `src/office.js` to convert a Word or Excel file before passing it to the same parser.

```js
async function importOffice(file) {
  const { text, filename } = await DeckOffice.read(file)
  return DeckIO.parse(text, filename)
}
```

`src/io.js` 可作为普通脚本加载，也可通过 CommonJS 引入。每次导入按顺序重建 `q1`、`q2` 等编号，保留题干相同的题目。缺失的可选文本和列表分别返回空字符串与空数组。所有内容均为纯文本，展示时请使用 `textContent`。

Load `src/io.js` as a classic browser script or a CommonJS module. Each import regenerates sequential IDs such as `q1` and `q2`. Repeated questions stay separate. Missing optional text and list fields become empty strings and arrays. Treat all imported content as plain text and render it with `textContent`.
