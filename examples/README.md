# 示范卡 · Example cards

这里有两张可以直接导入的示范角色卡，都是「OD 格式卡包」（一组 TXT 文件）。
Two ready-to-import example character cards, both in the "OD format" (a set of TXT files).

两张示范卡和本项目代码一样以 MIT 许可发布（见仓库根目录的 `LICENSE`）。
Both example cards are released under the MIT License, the same as the project code (see `LICENSE` in the repository root).

## 怎么导入 · How to import

1. 打开应用，进入「我的角色」，新建或导入角色时选择 OD 导入。
2. 把某一张卡文件夹里的**全部文件一起**拖进去（或者先把这个文件夹打成一个 zip，再选这个 zip）。
3. 核对每个文件识别出的类型，确认导入。

1. Open the app, go to "我的角色" (My characters), and choose the OD import when creating or importing a character.
2. Drop **all files** of one card folder in together (or zip the folder first and pick the zip).
3. Check the detected type of each file, then confirm.

## `starter/Zhou_Chi/` — 周迟 Zhou Chi v0.5.1（起步示范 · starter）

- **恋爱向**，慢热，不写亲密场景；角色是成年人（23 岁）：雨夜、借住约两周的学弟。应用内置的示范卡就是这一张。
- 带一个 4 个字段的状态追踪器（`07_State_Tracker.txt`）：时间、借住进度、表达好感的坦率程度、他正在留意的小事。
- 有中英两个开场（`05_Greeting.txt`、`05_Greeting_ZH.txt`）。

- **Romance**, slow burn, no intimate scenes; the character is an adult (23): a rainy night and a junior staying over for about two weeks. This is the card built into the app.
- Ships a 4-field state tracker (`07_State_Tracker.txt`): the clock, his stay, his changing candor, and what is on his mind.
- Two greetings, English and Chinese (`05_Greeting.txt`, `05_Greeting_ZH.txt`).

## `advanced/Sola_Vale/` — Sola Vale（进阶示范 · advanced）

- **恋爱向**，角色均为成年人：有亲密场景，但不露骨。**部分模型对亲密场景可能会收敛或拒绝**，这是模型一侧的行为。
- `03_Scenario.txt` 和 `03_Scenario_SlowBurn.txt` 是两种玩法的 Scenario（标准 / 慢热，整个暑假慢慢升温），**导入时二选一**：把不用的那个文件的类型改成「忽略」，或者干脆不拖进去。
- 这张卡的文件没有标题行，导入时请在名字一栏填 `Sola Vale`。
- 带状态追踪器（`07_Tracker.txt`）和中英两个开场。

- **Romance**, every character is an adult: intimate scenes, but not explicit. **Some models may tone down or refuse intimate scenes**; that is model-side behaviour.
- `03_Scenario.txt` and `03_Scenario_SlowBurn.txt` are two Scenario variants for different play styles (standard / slow burn across the whole summer). **Pick one when importing**: set the other file's type to "忽略" (ignore), or simply leave it out.
- The files carry no header line, so type `Sola Vale` into the name field when importing.
- Ships a state tracker (`07_Tracker.txt`) and two greetings, English and Chinese.
