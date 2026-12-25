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
    // Keep supplying real video frames, without rebuilding dozens of
    // gradients and paths on every tick of a stationary fixation.
    const rendered = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    canvas.width = 640
    canvas.height = 480
    let lastPose
    const draw = () => {
      if (pose !== lastPose) {
        drawSyntheticFace(rendered, ...pose)
        lastPose = pose
      }
      ctx.drawImage(rendered, 0, 0)
    }
    draw()
    const stream = canvas.captureStream(30)
    const timer = setInterval(() => {
      if (stream.active) draw()
      else clearInterval(timer)
    }, Math.round(1000 / (window.syntheticRate || 30)))
    window.captureCount++
    window.testStream = stream
    return stream
  }
})()
