# 客服思维导图

两套可以独立运行的中文交互网站。仓库附带 2026-12-26 的数据快照，默认只在浏览器所在电脑读取本地数据。

| 网站 | 可以查看的内容 | 本机入口 |
| --- | --- | --- |
| [Dify 客服意图导图](dify-mindmap-dashboard/) | 接待回复、资料问答、分类与路由规则、意图模拟器、知识库映射与数量核对 | [打开意图导图](http://127.0.0.1:18196/) |
| [客服情景模拟知识导图](assessment-map/) | 8 个业务主题、39 道情景题、9 份招聘版资料、追问逻辑树、评分依据、样例与参考答案 | [打开情景导图](http://127.0.0.1:18197/) |

**题库和答案均公开。** 招聘版是同一题目的另一套资料。题库中的模拟商品参数、报价和服务承诺仅适用于对应情景。

## 启动

使用 Python 3.10 或更新版本，无需安装 Python 第三方包。Windows 可以双击各目录里的 `启动.cmd`。在终端运行时，从仓库根目录执行以下命令，两个网站各用一个终端。

```sh
python dify-mindmap-dashboard/server.py --open
```

```sh
python assessment-map/server.py --open
```

按 Ctrl+C 停止对应服务。意图站沿用 Tailwind CSS 和 Google Fonts 外部资源，完整样式需要网络。情景站的页面资源均在本地。

## 查看对话逻辑

在情景站搜索 `L1-02`，点开追问条件即可查看相应的顾客回答。搜索 `L4-05` 可以看到顾客提供新尺寸后才能触发的后续分支。题目右侧可切换原题资料和招聘场资料，也可以进入追问演练。

在意图站打开路由模拟器，输入“这款床垫可以定制吗”，查看判定依据并定位导图节点。知识库同步看板支持导入 JSON 和模拟新增文档。

## 数据范围

- [意图站快照](dify-mindmap-dashboard/latest_sync.json) 包含知识库分组、统计、工作流检索绑定及资料目录。41,274 是历史案例库计数，仓库不含原始对话记录。意图规则保存在 [index.html](dify-mindmap-dashboard/index.html)。
- [考核站快照](assessment-map/snapshot.json) 包含完整题库、顾客画像、隐藏信息、条件变更、招聘版、评分标准和参考答案。评分样例与计分维度按题目展示。

## 可选的本地同步

启动时不配置环境变量即可使用仓库快照。以下功能仅适用于拥有相同服务结构和读取权限的维护者。SSH 使用本机配置，凭据和私有配置须保留在仓库外。

- 意图站使用 `DIFY_SSH_HOST`、`DIFY_PG_CONTAINER`、`DIFY_APP_ID` 和 `DIFY_DATASET_IDS`。最后一项是 JSON 对象，将 `catalog`、`qc-report`、`qc-card`、`qc-onboard`、`formal`、`archive`、`training`、`cases` 映射到自己的知识库 UUID。配置后通过 SSH 读取 Dify 的 PostgreSQL 容器，页面每 15 秒更新一次。可用 `--dump-json` 查看返回值。
- 情景站使用 `ASSESSMENT_SSH_HOST` 和 `ASSESSMENT_CONTAINER`。配置后可点击“同步题库”或使用 `--sync`。同步依赖相匹配的考核服务模块、题库清单及评分版本，校验通过后生成被 Git 忽略的 `snapshot.local.json`，保留仓库快照。
