# 本机语义检索

`public/words.bin` 是为手机裁剪的静态词向量表。权重来自 [MinishLab/potion-multilingual-128M](https://huggingface.co/minishlab/potion-multilingual-128M/tree/73908c3438cf03b6a01bcb9611d62b23d0726f08)，[Model2Vec](https://github.com/MinishLab/model2vec) 项目和上游词表说明见 [许可与归属](../public/MODEL-NOTICE.txt)。完整原始模型不随仓库分发。

保留中文词和原表前 42,000 行中的部分英文词。每个词使用 256 维有符号 8 位整数和一个浮点缩放因子，25,587 个词共 6,807,576 字节。应用启动后从自己的静态资源加载，先检查摘要和结构。未加载或校验失败时仍可按关键词、字段和关联进行匹配。用户资料不会因此发到模型仓库。

查询和当前有效的记忆在本机独立编码。中文按保留词表做前向最长匹配，英文按完整词匹配，忽略常用虚词和重复词，向量求和后归一化。余弦相似度达到 0.52 才加入语义排名。词向量、BM25 和字段线索参与融合，相关笔记的一跳邻居只用于补充。向量不另外存盘。这个简化编码器不等同于原始模型的分词与推理流程。专名、反义和未收录的词可能误匹配，语义接近不代表事实相同。

## 重建

日常开发直接使用已经生成的静态文件。只有需要复现裁剪时，才需从上述固定版本下载原始 `vocab.txt` 与 `model.safetensors`（共约 519 MB）。把二者放在项目外同一目录，执行以下命令。

```sh
npx tsx scripts/build-encoder.ts /path/to/model-files
```

脚本校验两个原文件的 SHA-256 后只读取词表和单个张量。生成文件 SHA-256 为 `a686164bd5a3259791c5bbf30c4748bf8a787f103d3842067a08140e2b79182b`。更换权重或词表时必须复核来源许可并同步调整应用中的摘要。

## 本机词义扩展

1.6 还使用[中文开放词网](https://bond-lab.github.io/cow/)的移动子集，共 13,849 组词，375,375 字节。按原始义项分组，保留 2 至 8 个汉字的词，移除单词组与过大的组。多义词贡献会降低。只用同义项匹配候选，不改写原始问答，也不会把扩展词送给搜索引擎。

资源为 [public/synsets.txt](../public/synsets.txt)，包含 Francis Bond 和 Shan Wang 的原始版权、完整使用许可和修改说明。来源固定为 [Open Multilingual Wordnet 的 cow 目录](https://github.com/omwn/omw-data/tree/406bf83b3c507a3d1f26e88252d5d66893fd36bf/wns/cow)。将其中的 `wn-data-cmn.tab` 和 `LICENSE`（保持原字节）放到项目外同一目录，通过 `node --import tsx scripts/build-synsets.ts /path/to/cow` 重建。构建脚本核对输入摘要，应用核对生成文件的 SHA-256。词网或向量任意一个没有加载完成时，其余路径仍可独立运行。
