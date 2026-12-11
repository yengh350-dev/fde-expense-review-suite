# 报销审核工作台

该模块提供登录、部门权限、单据和票据、分类规则、人工审核以及持久化审计。首次部署后，员工、规则和单据由组织录入。

- 员工仅能访问和修改本人单据。审核员只处理本部门已提交的单据。审计员只读操作索引。
- 管理员在「费用分类」设置一级类目、明细类目、票据要求与单笔限额，在「成员与权限」指定用户名、部门和角色，再将一次性激活码交给成员。成员激活时自行设置密码。
- 票据支持 PDF、JPG、PNG，每单最多 8 份，单份最多 10 MB。单据、票据和审计记录由后端持久保存。下载票据前会检查成员权限。
- 预检比较费用日期、附件、分类限额和重复票据。金额以人民币分计算，重复线索来自标准化票据号和附件 SHA-256。超限或疑似重复需人工复核，带风险通过需填写说明。
- 支持按状态、分类和费用日期筛选，查看金额总览，导出当前权限范围内的 CSV 台账。待审核单据可由申请人撤回到草稿。
- 审核决定只写入工作台。组织 ERP、付款、电子发票验真、OCR 与自有身份服务尚未接入。正式启用前由组织审核外部托管、人员权限以及数据留存政策。

## 构建与验证

```sh
npm ci
npm test
npm run build
```

使用 Node.js 24。测试使用临时数据库和票据，与线上数据隔离。`build.mjs` 将业务代码和网页资产构建到 `dist/server/index.js`。密码通过 Argon2id 加盐哈希，会话使用有效期八小时的安全 Cookie。系统仅存储激活码的摘要，激活码有效期为 72 小时并只能使用一次。

### Sites 托管

发布时使用 `d1: "DB"` 和 `r2: "BUCKET"`，从 `drizzle/` 安装表结构。配置 `EXPENSE_OWNER_EMAIL` 为 Sites 所有者的登录邮箱。所有者可在「成员与权限」为自己设置或重设工作台密码。日常使用工作台用户名和密码登录。

登录页配图由 OpenAI ImageGen 生成，主题为财务人员整理票据、报销单和核对清单，图中没有用户单据或可读票据信息。

## 独立部署

使用本目录的 Dockerfile，或在 Node 24 中执行 `npm ci`、`npm run build` 和 `npm start`。持久卷保存 SQLite 数据库和票据文件。Railway 自动提供 `RAILWAY_VOLUME_MOUNT_PATH` 和公开域名，其他宿主需设置 `EXPENSE_DATA_DIR` 与 `EXPENSE_PUBLIC_ORIGIN`。通过 HTTPS 公开，健康检查路径为 `/api/health`。

首次启动前，在可信的本地终端生成 12 字节随机激活码及其 SHA-256 摘要。只将摘要配置为运行时变量 `EXPENSE_OWNER_INVITE_SHA256`。

```sh
node -e 'const { randomBytes, createHash } = require("node:crypto"); const code = randomBytes(12).toString("hex"); console.log("激活码", code); console.log("摘要", createHash("sha256").update(code).digest("hex"));'
```

打开登录页，点击「首次使用？激活账号」，输入用户名 `admin`、刚生成的激活码与自行设置的密码。激活有效期从首次正常启动起算 72 小时。激活后可清除运行时摘要。定期备份整个持久卷，恢复时将该卷挂载到服务。
