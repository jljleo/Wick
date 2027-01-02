# Wick 界面参考库

从 [Vibe Design Tips](https://vibedesign.tips/) 选取适用于桌面助手的案例。每条都附上使用场景和检验方法。原站保留示例与动效，这里只记录 Wick 的设计取舍。

## 设置

- [033 · 拥挤布局](https://vibedesign.tips/033-crowded-layouts/)　导航按使用目的分组。「模型」页里，推理强度和连接测试紧随当前模型，下面列出所有已连接服务商。新用户没有服务商时只给一个连接入口。把窗口缩窄，确认能用键盘访问最后一家服务商。
- [028 · 布局移动](https://vibedesign.tips/028-layout-shift/)　「测试连接」会变成「取消测试」，点错一次就会中断请求。按钮悬停以浅底反馈，保留键盘焦点框。为状态图标单独留位，检查等待、成功、重试时的按钮坐标。失败原因可以向下展开。
- [017 · 加载反馈](https://vibedesign.tips/017-loading-states/)　同一个请求只提供一处进度提示。测试时保持其他设置可见，让人随时可以取消。无需为了展示动画而延长等待。

## 对话

- [012 · 消息气泡](https://vibedesign.tips/012-message-bubbles/)　用轮廓区分发言者。提问和回答均保留气泡。用左右位置、描边和角的方向区分角色，长消息在 85% 栏宽内换行。Wick 一次展示完整回答，省去模拟逐字生成的动效。
- [007 · 中西文排版](https://vibedesign.tips/007-type-switches/)　正文、标签和按钮分别试排。让一段中文包含英文模型名、数字、引号和手动换行，检查行首、行距和复制结果。保留用户输入的原文。
- [029 · 文字溢出](https://vibedesign.tips/029-text-overflow/)　长标识符换行，始终保留发送和停止的位置。用没有空格的长字符串测试提问和回答，再检查输入六行时仍能编辑最后一行。
- [032 · 滚动条](https://vibedesign.tips/032-scrollbars/)　对话与草稿分别滚动。保留原生键盘滚动，输入区最多显示四行。编辑草稿时检查正在回看的旧消息位置。
- [031 · 助手进度](https://vibedesign.tips/031-agent-loaders/)　展开时只在下一条回答的位置提示思考。收起时给左右短文字和动效留出位置，中间避开摄像头。结束提示限时，静息时不播放动画。

## 留待探索

- **动态 UI**　当固定排版难以满足资料对比或任务简报的阅读需求时，再探索按用户意图组合 Wick 预定义组件。可参考 [Thesys OpenUI](https://github.com/thesysdev/openui)。暂未选型或排期。

[交互约定](../../DESIGN.md#v2-操作与反馈) · [设置窗口检查](../scripts/settings-journey.mjs) · [多轮对话检查](../scripts/reading-journey.mjs)
