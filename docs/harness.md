# 手机端助手的运行过程

## 一条消息如何处理

输入先进入 `src/core/agent.ts`。一般问答交给模型。聊天中的月簿问题经过[只读查询和逐次授权](mobile-1.8.md)，不会交给公开搜索。写入、编辑和删除仍由用户在手机上核对。只允许通过检查的公开问题进入联网检索。中止生成时丢弃未完成结果，设置和记忆变更按 IndexedDB 写事务串行处理。

## 会话上下文

`src/core/context.ts` 处理接收方隔离及来源检查。`src/core/archive.ts` 将符合条件的旧摘录按连接分开压缩。`src/core/evidenceMemory.ts` 负责多路匹配、关联查找和去重。`src/core/contextPlan.ts` 计算可用空间并把近期轮次、摘要与相关片段放入本轮请求。详见[会话隐私边界](context.md)及[1.6 的检索方法与实测](harness-1.6.md)。

## 记忆

「记忆」是统一的查看、新增和搜索入口。生活偏好和按场景使用的回答方式出现在同一个偏好筛选中。原有的有效期、版本、置顶和反馈均保留。长期记忆与从反馈中学习仍可独立关闭。

长期条目区分用户身份、偏好、目标和事项。记录来源、起效时间、有效期和版本族。主动说「记住」会保存，通过一般对话发现的偏好要先确认。明确字段如称呼和居住地的变更会使前一个版本失效。检索时先按有效时间过滤，再将[设备端语义向量](encoder.md)、关键词 BM25、字段与概念匹配、相关记忆链接做倒数排名融合。过去的问题在本机独立召回。默认不向模型提供长期记忆。

[A-MEM](https://arxiv.org/abs/2502.12110) 的笔记关联和 [LongMemEval](https://arxiv.org/abs/2410.10813) 对更新、时间和缺少信息时的处理启发了这部分设计。本应用采用轻量的本机实现，没有复现这些研究的整套训练流程或给出基准成绩。

## 实时网页

助手页和搜索页使用相同的公开检索流程。存在性和词义问题先提取主题，用原问题组织最终回答。过滤只匹配提问套话的结果。对短中文词缺乏可靠命中时，手机可向[维基词典](https://zh.wiktionary.org/)补查词义，不附带密钥或历史记录。没有可核实材料时区分检索失败和未找到结果，允许重试。账本与敏感内容不走此流程。

城市天气使用 [Open-Meteo 预报](https://open-meteo.com/en/docs)和[地名查找](https://open-meteo.com/en/docs/geocoding-api)（GeoNames）。只使用输入的城市，不请求定位。提供近三天的预报，数据暂不可用时不使用旧网页替代。免费天气接口用于个人非商业试用，其他部署请遵守[服务条款](https://open-meteo.com/en/terms)。

公开索引采用 [Mwmbl](https://developer.mwmbl.org/)，并按语言查询 [MediaWiki](https://www.mediawiki.org/wiki/API:Search)。论文可附加 [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) 和 [DataCite](https://support.datacite.org/docs/api-queries)。服务设置可选择自建 [SearXNG](https://docs.searxng.org/dev/search_api.html) 或 [Tavily](https://docs.tavily.com/documentation/api-reference/endpoint/search)。各服务可能有跨域、网络、限额或授权限制。公开源的收录范围有限，新闻不保证覆盖全部地区和主题。

消息中的单个公开实体会查找规范词条与重定向。论文模式去除检索意图词再检索，优先展示出版记录。新闻模式要求来源有明确日期，并过滤过期和未来时间。除维基新闻外，中文问题使用[中新网即时订阅](https://www.chinanews.com.cn/rss/scroll-news.xml)，相关航天问题还会读取 [NASA](https://www.nasa.gov/) 和 [Spaceflight News API](https://api.spaceflightnewsapi.net/v4/docs/)。可以在设置中添加最多三个支持跨域的公开 HTTPS RSS 或 Atom 地址。固定订阅下载到本机再做匹配，不会向订阅站点发送问题。订阅只解析带日期的同站条目。

每个用户请求最多 8 次外部查找，不抓取任意搜索结果地址。具体属性允许在同名百科词条内核对公开表格，解析器只读取文本。排序考虑原始名次、主题相关性、子问题覆盖、多样性和重复内容。检索用的数据与对话、记忆和月簿分离。外部内容进入模型前标为非可信数据。只把实际检索到的来源提供为候选，模型输出的来源编号和逐句数字会再核对，对不上时最多修正一次，仍失败则返回摘录。

从搜索页选择「继续追问」，可以在同一会话里问「第 2 条来源具体说了什么」。应用直接取回上次对应摘录，保留原始检索时间，不默认把整段历史发给搜索站点。联网检索有时只返回相关主题，关键词命中和相似度排序并不保证支持问题中的每个条件。

设计参考 [BrowseComp-Plus](https://aclanthology.org/2026.acl-long.1023/) 中对检索和回答能力的区分，以及 [ALCE](https://arxiv.org/abs/2305.14627) 的引用质量研究。公开网页的到达时间、收录和可用性会变化。

## 自迭代

习惯按照问答、写作、计划和联网研究分开。明确调整会触发有限的回答或检索策略。开启学习后，对同类的不同问题，两次明确认可的相同回答形式或多源引用也可归纳出一项试用习惯。已拒绝的同类版本不会自动重建。两次不同问题获用户明确认可，且通过可机械检查的输出要求，才能转为常用。反对反馈会回退当前习惯，替换和手动撤销保留版本关系。用户可以暂停学习。模型输出、网页和账单均不能自行写入习惯。

参考 [Agentic Context Engineering](https://arxiv.org/abs/2510.04618) 的增量上下文更新与 [Memento-Skills](https://arxiv.org/abs/2603.18743) 的经验重用。这里的策略限于固定白名单，不训练参数、不下载可执行技能、不修改本机代码。
