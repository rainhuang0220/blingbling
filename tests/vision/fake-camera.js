// Installed before page scripts, in an isolated browser. The platform camera
// method is replaced outright. Never save or invoke the real implementation.
;(() => {
  let pose = [0, 0, 0]
  window.captureCount = 0
  window.setTestGaze = (x, y, blink = 0) => {
    pose = [x, y, blink]
  }
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (!constraints.video || constraints.audio !== false) throw Error('Expected only a video request')
    const canvas = document.createElement('canvas')
    const draw = () => drawSyntheticFace(canvas, ...pose)
    draw()
    const stream = canvas.captureStream(30)
    const timer = setInterval(() => {
      if (stream.active) draw()
      else clearInterval(timer)
    }, 33)
    window.captureCount++
    window.testStream = stream
    return stream
  }
})()
