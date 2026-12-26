# 眼控验证 · Eye input validation

## 用自己的设备检查

先试一轮，再决定是否微调。浏览器会在本地处理摄像头画面。请保留原始学习资料和进度备份，无需上传人脸或题目。

1. 在均匀光线下打开「眼控」，选「开启摄像头，校准视线和头动」。跟随蓝点，按提示小幅移动头部。提示采样不足时，继续看当前蓝点。
2. 试选时先看中央提示，再看指定的英文或译文。底部显示「已锁定」后单眨任意一只眼，另一眼保持睁开。普通双眼眨不会在单眨模式下选中。也可以在开始前选择双眼慢眨。
3. 比较八轮的首次锁定时间和连续可确认时间。落点是摄像头的估计值。稳定选中一张大卡片时，圆点与某个单词仍可能相距较远。换坐姿、眼镜反光和帧率降低都可能导致误差。
4. 「视线点」显示估计位置，「只看不答」可以在真实题目上检查卡片与落点而不提交。按 R 可回中。如果重新校准或切换模型，一次只改变一个条件。
5. 最近一轮完整报告仅保留在浏览器本地，可以在眼控首页导出或删除。报告记录每轮结果、时序、汇总误差和计数，不包含图像、逐帧视线、题目或个人答题记录。左、上、英文和 A 等统计可能覆盖同一次试选，请勿累加分母。

| 结果 | 统计方法 |
| --- | --- |
| 命中 · Hit | 在时限内用眨眼确认了提示指定的目标 |
| 误选 · Wrong | 确认了其他目标，按提示要求的目标归组 |
| 未锁定 · No lock | 超时前从未锁定指定目标，也没有确认其他目标 |
| 未确认 · Unconfirmed | 曾经锁定指定目标，但没有在时限内确认任何选项 |
| 中位用时 · Median lock time | 从预读结束到首次锁定指定目标，只计实际锁定过的样本 |

## What the checks cover

A [synthetic calibration suite](../tests/target-axes.test.cjs) tests skew between the left and right columns, agreement across independent calibration passes and bounds on corrections. Other tests cover [center stability](../tests/target-center.test.cjs), [same-card word changes](../tests/target-read-wink.test.cjs), [slight narrowing of the other eye](../tests/target-partner.test.cjs) and [report isolation](../tests/target-access.test.cjs). The tracker cannot infer a target change or closure that falls entirely between captured frames. A calibration can also become less accurate if posture or lighting changes.

## Reproduce the checks

See [Contributing](../CONTRIBUTING.md) for installation. Run `npm test` for the boundary cases and `npm run test:browser` for the real UI with synthetic inputs. The latter exercises a full 5 fps session, a stalled detector, cancellation, trial timeouts, progress isolation and resource release. The optional `npm run test:vision` uses the bundled model and a procedurally drawn face.

```sh
npm run benchmark:eye
node tests/benchmark.cjs --json
```

The two-eye compatibility [benchmark](../tests/benchmark.cjs) uses seed `0x1b11b11`, eight synthetic signal conditions, three frame rates (5, 10, 25 Hz), six calibrations per combination and eight targets per calibration. It varies frame spacing by ±12%, adds noise and covers weak left or right signals, drift, relative eye separation and pose. Timings start when the synthetic gaze changes. UI trials also include the person's reaction time.

| Synthetic reference run | Hits | Wrong | No lock | Unconfirmed | Median / p95 to lock |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 1144 / 1152 | 0 | 0 | 8 | 495 / 773 ms |
| Left | 575 / 576 | 0 | 0 | 1 | 494 / 774 ms |
| Right | 569 / 576 | 0 | 0 | 7 | 495 / 773 ms |
| Text | 569 / 576 | 0 | 0 | 7 | 495 / 773 ms |
| Letter | 575 / 576 | 0 | 0 | 1 | 494 / 775 ms |
| 400 ms blink | 568 / 576 | 0 | 0 | 8 | 497 / 772 ms |
| 500 ms blink | 576 / 576 | 0 | 0 | 0 | 486 / 775 ms |

The benchmark fails on any wrong choice, fewer than 98% total confirmations, fewer than 95% in a group, more than 2% missed locks in a group, p95 over one second, or fewer than 99.5% confirmations with 500 ms closures. Separate checks cover 288 reading sequences, 576 short blinks and 144 large changes in apparent scale.

The [full calibration check](../tests/vision/full-calibration.cjs) uses procedurally drawn frames, synthetic head movement and scheduled left and right winks. It also inserts two ordinary blinks. Its timing depends on device load. The benchmark table above uses a separate, fixed-seed two-eye fixture.

**These are repeatable software checks. They do not estimate accuracy on real people.** To compare devices, report the browser, approximate setup, mode, observed frame rate and counts across several eight-target runs. Separate first-pass results from results after a correction. Keep camera frames and personal study data private.
