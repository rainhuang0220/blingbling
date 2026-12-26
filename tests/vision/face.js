// Procedural, non-identifying synthetic face, no input media or personal data.
// gaze x and y in VIEWER coordinates [-1,1] (mirrored camera). Blink = 1 closed.
function drawSyntheticFace(canvas, x = 0, y = 0, blink = 0) {
  if (canvas.width !== 640) canvas.width = 640
  if (canvas.height !== 480) canvas.height = 480
  let c = canvas.getContext('2d')
  c.lineCap = 'round'
  c.lineJoin = 'round'
  function fill(s, col, stroke, w = 1) {
    let p = new Path2D(s)
    if (col) {
      c.fillStyle = col
      c.fill(p)
    }
    if (stroke) {
      c.lineWidth = w
      c.strokeStyle = stroke
      c.stroke(p)
    }
    return p
  }
  function ellipse(a, b, r, s, color, angle = 0) {
    c.beginPath()
    c.ellipse(a, b, r, s, angle, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }
  function grad(a, b, r, ...cols) {
    let g = c.createRadialGradient(a, b, 1, a, b, r)
    cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col))
    return g
  }
  function tone(a, b, r, s, col, angle = 0) {
    c.save()
    c.translate(a, b)
    c.rotate(angle)
    c.scale(1, s / r)
    ellipse(0, 0, r, r, grad(0, 0, r, col, col.slice(0, 7) + '00'))
    c.restore()
  }
  c.fillStyle = grad(320, 150, 500, '#fff', '#b1bbc6')
  c.fillRect(0, 0, 640, 480)
  fill('M90 480 Q95 438 223 414 L414 414 Q535 438 551 480Z', '#13475e')
  fill('M250 315 L390 315 L402 416 Q323 520 237 416Z', grad(320, 324, 132, '#411f17', '#ad6949', '#dc9c74'))
  for (let sign of [-1, 1]) {
    ellipse(320 + sign * 124, 234, 20, 44, '#c88769', sign * 0.15)
    ellipse(320 + sign * 131, 228, 9, 26, '#9a543c', sign * 0.15)
  }
  fill(
    'M320 30 C119 30 187 289 225 339 C255 376 278 413 320 412 C362 413 385 376 415 339 C453 289 521 30 320 30Z',
    grad(306, 215, 199, '#ffe2be', '#f3be94', '#af7056'),
  )
  tone(313, 128, 105, 77, '#ffeac6d2')
  fill(
    'M193 223 Q137 34 259 21 Q400 -39 445 76 Q477 115 446 227 L426 139 L389 84 Q343 114 248 96 Q222 94 205 150Z',
    grad(325, 136, 147, '#1a1110', '#291b19', '#3d2a26'),
  )
  for (let sign of [-1, 1]) {
    c.save()
    c.translate(320, 0)
    c.scale(sign, 1)
    tone(88, 257, 51, 50, '#be513553')
    tone(18, 252, 22, 63, '#9a4f32ac', -0.15)
    tone(58, 205, 64, 42, '#6e341ef0')
    tone(51, 230, 46, 16, '#a55934bb')
    fill('M21 185 Q48 158 85 171 Q97 174 106 187 Q77 173 45 185 Q17 198 21 185', '#41271d')
    // Anatomical left appears on the right in the unmirrored camera.
    let k = Array.isArray(blink) ? blink[sign > 0 ? 0 : 1] : blink
    let center = 57
    tone(center, 212, 37, 21, '#ebb08b')
    let path = 'M26 218 Q49 ' + (191 + 47 * k) + ' 88 211 Q55 ' + (240 - 2 * k) + ' 26 218'
    let p = fill(path, '#f9ede4', '#734332', 1.8)
    c.save()
    c.clip(p)
    let ix = center - sign * 11 * x,
      iy = 214 + 7 * y
    ellipse(ix, iy, 13, 13, grad(ix - 1, iy + 5, 16, '#976238', '#654328', '#291f1d', '#090e13'))
    ellipse(ix, iy, 7.5, 7.5, '#140f0f')
    ellipse(ix + 4, iy - 4, 2.7, 2, '#fff')
    tone(58, 200, 53, 14, '#351c18aa')
    c.restore()
    fill('M26 218 Q49 ' + (191 + 47 * k) + ' 88 211', null, '#341e16', k > 0.7 ? 3.2 : 2.2)
    fill('M27 210 Q48 ' + (182 + 39 * k) + ' 88 203', null, '#633a2f77', 1.7)
    fill('M7 302 Q19 296 23 299 Q19 305 7 302', '#572a1c')
    fill('M24 282 Q39 304 17 307', null, '#80402595', 1.4)
    tone(17, 321, 8, 18, '#ffe7ca63')
    tone(9, 315, 7, 23, '#88412d76')
    c.restore()
  }
  tone(320, 300, 33, 12, '#9d513899')
  tone(320, 244, 19, 53, '#ffe4c4')
  tone(317, 287, 25, 13, '#ffe7c4')
  tone(320, 361, 41, 12, '#713f319d')
  fill(
    'M273 331 Q299 334 310 327 L320 329 L330 327 Q357 334 367 331 Q345 358 320 355 Q295 357 273 331',
    '#a05143',
  )
  tone(320, 347, 35, 8, '#fbab98')
  fill('M273 331 Q300 338 320 337 Q345 338 367 331', null, '#653329', 2.5)
  tone(320, 378, 45, 23, '#f6c096bb')
  return canvas
}
