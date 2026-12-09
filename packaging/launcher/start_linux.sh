#!/bin/sh
# SlothTale v0.30.1 - Linux launcher. Run it in a terminal and keep that terminal open.
# Only starts local_server.py next to this file. Never receives or stores a model API key.

finish() {
  # When started by double-click the terminal closes with the script, so wait first.
  if [ -t 0 ]; then
    echo
    printf '%s' "按回车键退出……"
    read -r _
  fi
  exit "$1"
}

cd "$(dirname "$0")" || {
  echo "启动失败：进不了启动文件所在的文件夹。请把整个压缩包重新解压后再试。"
  finish 1
}

echo "正在打开 树懒物语 SlothTale v0.30.1，请稍等……"

if [ ! -f "./local_server.py" ]; then
  echo "启动文件不完整。请先解压整个压缩包，不要只把 start_linux.sh 拿出来。"
  finish 1
fi

PYTHON="$(command -v python3 2>/dev/null)"
if [ -z "$PYTHON" ] || ! "$PYTHON" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then
  echo "需要 Python 3（3.8 或更新的版本），这台电脑上没有找到。"
  echo "请用系统的软件包管理器安装 python3，例如："
  echo "  Debian / Ubuntu：sudo apt install python3"
  echo "  Fedora：sudo dnf install python3"
  echo "装好后再运行 start_linux.sh。"
  finish 1
fi

"$PYTHON" ./local_server.py
status=$?
if [ "$status" -ne 0 ]; then
  echo
  echo "没有启动成功。请按上方中文提示处理，然后再次运行 start_linux.sh。"
  echo "请不要直接双击 index.html；那样读不到原来的聊天。"
  finish "$status"
fi
exit 0
