#!/usr/bin/env node
// 约定体检的命令行入口（0.3.2）
//
// 为什么要有这个文件：
// scripts/commitment-check.mjs 判断「我是不是被当脚本启动」用的是
//   pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
// 所以外面写一个包装脚本、里面 await import('.../commitment-check.mjs') 是不行的：
// argv[1] 是包装脚本，两边永不相等 —— 一行不打印、退出码 0，看着像「体检过了，一条都没事」，
// 其实根本没跑（2026-12-07 撞过一次，安静了 10 个小时）。
//
// 想要一个能写进 cron / 定时任务的绝对路径入口，就跑这个文件：
//   node <包目录>/scripts/commitment-check-cli.mjs           只核不写
//   node <包目录>/scripts/commitment-check-cli.mjs --json    结构化输出
//   node <包目录>/scripts/commitment-check-cli.mjs --apply   只核 + 给 interval 型推期
//
// 数据目录默认跟主程序一致（HC_DATA_DIR 或默认库），不在这里另算一份。

import { main } from './commitment-check.mjs'

try {
  await main()
} catch (错误) {
  console.error('约定体检没跑成：' + (错误 && 错误.message ? 错误.message : 错误))
  process.exit(1)
}
