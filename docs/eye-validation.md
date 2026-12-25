# 眼控验证 · Eye input validation

## 用自己的设备检查

先试一轮，再决定是否微调。浏览器会在本地处理摄像头画面。请保留原始学习资料和进度备份，无需上传人脸或题目。

1. 保持光线均匀，在距屏幕约半米的位置完成一次校准。只有「四角定位」可以同时比较上下和左右。
2. 点「试选」。先看中央，等提示出现再看指定文字或字母。字母变蓝后慢眨一次。帧率低时建议慢眨约半秒。没反应就等倒计时结束，让这次尝试计入报告。
3. 做完八次，查看「文字」和「字母」两行，再对照左右差异。比如右侧四次有两次没锁定，另外两次都命中，右侧成绩就是 2/4。若锁定后经常没确认，先调整眨眼节奏。若始终是同一侧没锁定，再试单侧校准。
4. 保持相同条件再测两轮，避免凭一次结果判断。每次只改一个变量。换坐姿后可先重复试选，再做「快速回中」对比。读一段较长题干，确认自然眨眼不会提交。需要更严格的保护时可打开「静读」。
5. 「导出匿名报告」只在本地生成汇总 JSON。各组有交叉，例如右上角文字同时属于右侧、上方、文字和 B，不能把这些分母相加。退出眼控后，本轮校准和报告会清除。

| 结果 | 统计方法 |
| --- | --- |
| 命中 · Hit | 在时限内用眨眼确认了提示指定的目标 |
| 误选 · Wrong | 确认了其他目标，按提示要求的目标归组 |
| 未锁定 · No lock | 超时前从未锁定指定目标，也没有确认其他目标 |
| 未确认 · Unconfirmed | 曾经锁定指定目标，但没有在时限内确认任何选项 |
| 中位用时 · Median lock time | 从预读结束到首次锁定指定目标，只计实际锁定过的样本。轮选时代表等待时间 |

## Why one side could improve after a second pass

A [regression fixture](../tests/calibration.test.cjs) combines a weak horizontal response on the right (0.028 versus 0.120 on the left) with a gradual 0.025 shift of the neutral position. In the original calibration the pooled drift threshold accepted that shift. The estimated center then consumed much of the rightward movement. The four text targets produced A, no lock, C, no lock. Collecting the right side again at the new center recovered B and D.

The new pass samples the center three times, aligns each half to the latest center, then fits the two sides. The same synthetic case resolves A, B, C and D in one pass. This demonstrates a reproducible failure mechanism. Lighting, glasses, eye visibility and head movement can cause similar symptoms on a real device.

## Reproduce the checks

See [Contributing](../CONTRIBUTING.md) for installation. Run `npm test` for the boundary cases and `npm run test:browser` for the real UI with synthetic inputs. The latter exercises a full 5 fps session, a stalled detector, cancellation, trial timeouts, progress isolation and resource release. The optional `npm run test:vision` uses the bundled model and a procedurally drawn face.

```sh
npm run benchmark:eye
node tests/benchmark.cjs --json
```

The [benchmark](../tests/benchmark.cjs) uses seed `0x1b11b11`, eight synthetic signal conditions, three frame rates (5, 10, 25 Hz), six calibrations per combination and eight targets per calibration. It varies frame spacing by ±12%, adds noise and covers weak left or right signals, drift, relative eye separation and pose. Timings start when the synthetic gaze changes. UI trials also include the person's reaction time.

| Synthetic reference run | Hits | Wrong | No lock | Unconfirmed | Median / p95 to lock |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 1141 / 1152 | 0 | 0 | 11 | 551 / 773 ms |
| Left | 573 / 576 | 0 | 0 | 3 | 550 / 774 ms |
| Right | 568 / 576 | 0 | 0 | 8 | 551 / 773 ms |
| Text | 569 / 576 | 0 | 0 | 7 | 551 / 772 ms |
| Letter | 572 / 576 | 0 | 0 | 4 | 550 / 775 ms |
| 400 ms blink | 565 / 576 | 0 | 0 | 11 | 550 / 772 ms |
| 500 ms blink | 576 / 576 | 0 | 0 | 0 | 552 / 775 ms |

The benchmark fails on any wrong choice, fewer than 98% total confirmations, fewer than 95% in a group, more than 2% missed locks in a group, p95 over one second, or fewer than 99.5% confirmations with 500 ms closures. Separate checks cover 288 reading sequences, 576 short blinks and 144 large changes in apparent scale.

**These are repeatable software checks. They do not estimate accuracy on real people.** To compare devices, report the browser, approximate setup, mode, observed frame rate and counts across several eight-target runs. Separate first-pass results from results after a correction. Keep camera frames and personal study data private.
