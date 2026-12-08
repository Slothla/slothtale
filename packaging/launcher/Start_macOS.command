#!/bin/bash
# SlothTale v0.30.0 - macOS launcher. Double-click to start; keep the Terminal window open.
# Only starts local_server.py next to this file. Never receives or stores a model API key.

finish() {
  # A double-clicked .command closes with the script, so wait before leaving.
  if [ -t 0 ]; then
    echo
    read -r -p "按回车键关闭这个窗口……" _
  fi
  exit "$1"
}

cd "$(dirname "$0")" || {
  echo "启动失败：进不了启动文件所在的文件夹。请把整个压缩包重新解压后再试。"
  finish 1
}

echo "正在打开 树懒物语 SlothTale v0.30.0，请稍等……"

if [ ! -f "./local_server.py" ]; then
  echo "启动文件不完整。请先解压整个压缩包，不要只把 Start_macOS.command 拖出来。"
  finish 1
fi

usable() {
  # $1 = path to a python3. True when it really runs and is 3.8 or newer.
  [ -x "$1" ] || return 1
  if [ "$1" = "/usr/bin/python3" ] && ! /usr/bin/xcode-select -p >/dev/null 2>&1; then
    # Without the Xcode command line tools this file is only a placeholder.
    return 1
  fi
  "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1
}

PYTHON=""
for candidate in \
  "$(command -v python3 2>/dev/null)" \
  /opt/homebrew/bin/python3 \
  /usr/local/bin/python3 \
  /Library/Frameworks/Python.framework/Versions/Current/bin/python3 \
  /usr/bin/python3
do
  if [ -n "$candidate" ] && usable "$candidate"; then
    PYTHON="$candidate"
    break
  fi
done

if [ -z "$PYTHON" ]; then
  echo "需要 Python 3（3.8 或更新的版本），这台 Mac 上没有找到。"
  echo "任选一种方式安装，装好后再双击 Start_macOS.command："
  echo "  1. 打开“终端”，输入 xcode-select --install 后按回车，按提示安装“命令行开发者工具”；"
  echo "  2. 或者到 https://www.python.org/downloads/ 下载 macOS 安装包并安装。"
  finish 1
fi

"$PYTHON" ./local_server.py
status=$?
if [ "$status" -ne 0 ]; then
  echo
  echo "没有启动成功。请按上方中文提示处理，然后再次双击 Start_macOS.command。"
  echo "请不要直接双击 index.html；那样读不到原来的聊天。"
  finish "$status"
fi
exit 0
