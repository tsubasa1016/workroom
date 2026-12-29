# Workroom 发布包

[English](RELEASE.md)

WR-PKG-001 从同一个经过审核的集成提交生成包含源码和构建文件的发布包。该提交包含 Workroom 应用、`deploy/company` 下的企业部署文件和 `deploy/demo` 下使用虚构数据的演示部署文件。请在可信的 Git 工作副本中运行打包工具，所需工具为 Git、Node.js 24 或更高版本、GNU tar 和 gzip。

```sh
node tools/release/assemble.mjs . <full-commit-id> <new-output-directory>
cd <new-output-directory>
sha256sum -c SHA256SUMS
```

请提供获准发布的完整提交 ID。两个压缩包都使用明确列出的文件白名单，并包含相同的 Git 归档提交元数据。打包工具读取已提交的 Git blob 对象，逐一核对归档文件与对应对象的内容，再用 gzip 压缩，且不在文件头中写入文件名或时间戳。若要跨主机逐字节比较，请确保各主机使用的 Git 和 gzip 版本一致。只要缺少白名单中的任何文件，打包就会在创建输出目录之前中止。若集成过程中新增了必需文件或更改了必需文件的名称，请同步更新白名单。

| 发布包 | 使用指南 |
| --- | --- |
| `workroom-<commit>-clean.tar.gz` | 企业部署请参阅 [`deploy/company/README.md`](deploy/company/README.md) 的[简体中文版](deploy/company/README.zh-CN.md) |
| `workroom-<commit>-demo.tar.gz` | 如需在 localhost 上运行一次性演示环境，请参阅 [`deploy/demo/README.md`](deploy/demo/README.md) 的[简体中文版](deploy/demo/README.zh-CN.md) |

企业部署初始化时需要使用不含账号的 realm 模板，因此 clean 包中包含该模板。演示启动器在运行时生成安装所需的全部凭据。白名单排除了测试文件、仓库元数据、依赖项、运行时目录、数据库副本、备份和凭据文件。

请在仓库中运行归档检查。未设置 `WR_RELEASE_TEST_COMMIT` 时会跳过完整打包测试。指定包含 `app/` 的已审核集成提交后，测试会构建两个完整的压缩包，并验证其哈希值、完整文件清单和来源提交。

```sh
WR_RELEASE_TEST_COMMIT=<full-commit-id> node --test --test-isolation=none tools/release/assemble.test.mjs
```

[演示指南](deploy/demo/README.zh-CN.md)另列了运行时验收方案。发布审批记录应注明通过测试的提交及其对应的 `SHA256SUMS`。
