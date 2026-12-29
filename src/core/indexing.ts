// 每批结束后检查一次耗时，超出时间片就把主线程交还给触摸、滚动与绘制。
export type Checkpoint = () => Promise<void> | undefined

export function frameBudget(): Checkpoint {
  let start = performance.now()
  return () => {
    if (performance.now() - start < 4) return
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        start = performance.now()
        resolve()
      }, 0),
    )
  }
}
