import { execFile } from 'node:child_process'
// 直接内联测一本：临时把 LIBRARY 指向只含一本书的目录太重，改成把脚本改成接受单本参数更省。
// 这里用环境变量 FILTER 控制，先改主脚本支持 FILTER。
