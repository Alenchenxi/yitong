# hotel-recruit — 酒店招聘报名（H5 + 飞书多维表格）

推广员专属链接收集酒店招聘报名，数据落飞书 Base，按推广员统计转化。

## 结构
- `public/index.html` H5 单页：酒店列表 + 报名表单，零构建零依赖
- `src/app.js` Node 20 服务（无 npm 依赖）：`/api/config` `/api/apply` `/api/visit` `/api/stats` `/api/admin/hotels` `/api/admin/media`
- `config/hotels.json` 招聘配置与酒店初始种子（当前 22 家）。酒店展示字段：region/name/hours/pay/newYearPay/rest/deposit/accommodation/overtime/transport/bonus/highlight/note/address（`deposit` 押金收取，默认 10 元，可后台配置）；可选 `paused: true` 暂停报名、`warning: true` 报名提醒（亮点文案红色强调）；顶层配置上岗日期、最低年龄和公开联系电话。**酒店列表已改为页面后台维护**：`data/hotels-admin.json` 存在时覆盖本文件的 hotels 列表，本文件只在首次/「恢复默认种子」时作为种子；顶层字段仍以本文件为准（改完需 `bash deploy.sh` rebuild）
- `public/hotels.html?token=<ADMIN_TOKEN>` 酒店信息管理页（与报表页共用令牌）：新增/编辑/删除/上下排序/暂停酒店，上传酒店照片（1~3 张）与群码，保存后招聘页与报名校验即时生效，无需 rebuild。整表保存前留 `.bak`，写盘失败不动内存
- `data/uploads/img|qr/` 页面后台维护时上传的照片与群码（挂载卷，重建不丢），静态路由 `/img/` `/qr/` 优先查这里、miss 再回退 `public/`；上传图带 ETag 协商缓存，同名替换刷新即生效
- `public/img/` 酒店照片目录：文件名 = 酒店名-1.jpg ~ -3.jpg（与 name 完全一致），缺图自动显示区域色占位块；页面上传的同名图优先
- `public/qr/` 酒店微信群二维码目录：文件名 = 酒店名.jpg 或 .png（与 name 完全一致，优先 .jpg 回退 .png），报名成功弹窗展示对应群码；缺图的酒店自动隐藏二维码行；页面上传的同名图优先
- `public/campus-qr.jpg` 燚桐校园云小程序码，报名成功弹窗（与酒店群码并排）和推广海报共用。推广海报底部有一条校园云专区，是生成海报时用代码画在底图下方的（文案与位置在 `index.html` 的 `POSTER_CAMPUS` 常量），`poster.png` 里不含这块；小程序码加载失败时整条不画
- `config/inviters.json` 推广员字典 `{编码: 姓名}`，推广员链接 = `https://<域名>/zhaopin/?inviter=<编码>`
- `data/` 访问日志 jsonl（按月分文件）、`hotels-admin.json` 酒店页面数据、`uploads/` 页面上传的照片与群码，已 gitignore；都在挂载卷内，重建不丢

## 部署
服务器（121.40.26.41）部署目录是 `/home/yitongxiaoyuanyun/hotel-recruit`：整仓 git 克隆的稀疏检出（`.git/info/sparse-checkout` 只保留根文件、`yitong/`、`hotel-recruit/`，排除 `jiajiao/`、`jiajiao-v2/`），`.env` 与 `data/` 放在该目录内、已被 gitignore。首次需 `cp .env.example .env` 填好。

更新：`cd /home/yitongxiaoyuanyun && git pull --ff-only`（GitHub 直连易断，失败多重试）→ `cd hotel-recruit && bash deploy.sh`（rebuild，改配置或代码都靠它，`docker compose restart` 不生效）。

日常改酒店（增删改、暂停、照片、群码）不用走上面流程：打开 `https://yitongjiajiao.cn/zhaopin/hotels.html?token=<ADMIN_TOKEN>` 在页面上操作，数据落 `data/` 卷，保存即生效。只有改代码、页面样式或顶层招聘配置（标题/上岗日期等）才需要 git + rebuild。

域名 `yitongjiajiao.cn`（已备案 https），nginx 复用现有 server 块加子路径反代（注意 proxy_pass 结尾的 `/`，它会剥掉前缀）：

```nginx
location /zhaopin/ {
    proxy_pass http://127.0.0.1:8090/;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

推广员链接格式：`https://yitongjiajiao.cn/zhaopin/?inviter=p001`。微信内打开必须 https + 备案域名，裸 IP 打不开。

## 统计
`https://<域名>/api/stats?token=<ADMIN_TOKEN>`：各推广员访问数/报名数/转化率；报名明细直接看飞书 Base（提交时间列为自动创建时间）。

## 红线
- `.env` 不进 git、不进镜像（.dockerignore 已排除）
- 手机号在飞书查重：已报名则更新填写内容（酒店可换），推广员归属保持首次提交不改
- 「报名类型」单选字段只在首次创建时写「新报名」（更新重复提交不改）；「是否有酒店工作经验」随每次提交更新（未勾选=无经验）；历史记录已回填「旧报名」。行填色规则（新报名蓝/旧报名米色）在飞书表格视图的「条件染色」里手动配置，API 不支持
- 报名酒店下拉选项由提交自动创建，无需在飞书手动维护
- 飞书「备选酒店」是文本列（选填，不能与报名酒店相同、不能是暂停中的酒店）：程序首次需要时自动新增，并与报名信息同一次写入；重复提交未填即清空。新增字段接口不能指定位置，列会排在最右，需在飞书里手动拖到「报名酒店」后面；列的检查或新增失败不影响报名（降级为不带备选并打 `[backup]` 日志）
- 短信验证码（火山引擎 SMS，`src/sms.js` V4 签名零依赖）：6 位 / 5 分钟有效 / 同号 60s 重发 / 每 IP 每分钟 1 条；5 个 `SMS_*` 环境变量全配置才启用校验，未配置时报名不受影响（发送接口返回「短信服务未配置」）；网关服务名是 `volcSMS` 不是 `volc`
- 公开联系电话未确认前保持 `contact.phone` 为空，前端只显示“报名后专员回电”，禁止填入占位号码
