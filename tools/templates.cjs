// file:// may navigate to a local JSON/TXT file even with a download attribute.
// Bundle the public templates so all five downloads work from a single page.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const data = {}
for (const ext of ['docx', 'xlsx', 'txt', 'csv', 'json']) {
  data[ext] = fs.readFileSync(path.join(root, 'examples', 'sample.' + ext)).toString('base64')
}
fs.writeFileSync(
  path.join(root, 'src', 'templates.js'),
  '// Generated from examples by node tools/templates.cjs\nwindow.publicTemplates = ' +
    JSON.stringify(data, null, 2) +
    ';\n',
)
