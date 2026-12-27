# 手机端助手的运行过程

## 一条消息如何处理

输入先进入 `src/core/agent.ts`。敏感内容、账本、历史、记忆读写有各自的本机路径。只有通过输入检查的公开问题才进入搜索。语言模型只生成文本，无法通过生成指令直接访问设备或调用支付功能。中止生成时丢弃未完成结果，设置和记忆变更按 IndexedDB 写事务串行处理。

## 记忆

长期条目区分用户身份、偏好、目标和事项。记录来源、起效时间、有效期和版本族。主动说「记住」会保存，通过一般对话发现的偏好要先确认。明确字段如称呼和居住地的变更会使前一个版本失效。检索时先按有效时间过滤，再将关键词 BM25、字段与概念匹配、相关记忆链接做倒数排名融合。过去的问题在本机独立召回。默认不向模型提供长期记忆。

[A-MEM](https://arxiv.org/abs/2502.12110) 的笔记关联和 [LongMemEval](https://arxiv.org/abs/2410.10813) 对更新、时间和缺少信息时的处理启发了这部分设计。本应用采用轻量的本机实现，没有复现这些研究的整套训练流程或给出基准成绩。

## 实时网页

公开索引采用 [Mwmbl](https://developer.mwmbl.org/)，并按语言查询 [MediaWiki](https://www.mediawiki.org/wiki/API:Search)。论文可附加 [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) 和 [DataCite](https://support.datacite.org/docs/api-queries)。服务设置可选择自建 [SearXNG](https://docs.searxng.org/dev/search_api.html) 或 [Tavily](https://docs.tavily.com/documentation/api-reference/endpoint/search)。各服务可能有跨域、网络、限额或授权限制。公开源的收录范围有限，新闻不保证覆盖全部地区和主题。

每个用户请求最多 8 次外部查找，不抓取任意搜索结果地址。具体属性允许在同名百科词条内核对公开表格，解析器只读取文本。排序考虑原始名次、主题相关性、子问题覆盖、多样性和重复内容。检索用的数据与对话、记忆和月簿分离。外部内容进入模型前标为非可信数据。只把实际检索到的来源提供为候选，模型输出的来源编号和逐句数字会再核对，对不上时最多修正一次，仍失败则返回摘录。

设计参考 [BrowseComp-Plus](https://aclanthology.org/2026.acl-long.1023/) 中对检索和回答能力的区分，以及 [ALCE](https://arxiv.org/abs/2305.14627) 的引用质量研究。公开网页的到达时间、收录和可用性会变化。

## 自迭代

习惯按照问答、写作、计划和联网研究分开。新反馈触发受限的回答或检索策略，先进入试用。两次不同问题获用户明确认可，且通过可机械检查的输出要求，才能转为常用。反对反馈会回退当前习惯，替换和手动撤销保留版本关系。用户可以暂停学习。模型输出、网页和账单均不能自行写入习惯。

参考 [Agentic Context Engineering](https://arxiv.org/abs/2510.04618) 的增量上下文更新与 [Memento-Skills](https://arxiv.org/abs/2603.18743) 的经验重用。这里的策略限于固定白名单，不训练参数、不下载可执行技能、不修改本机代码。
