# Novel Edit

Novel Edit 是面向小说作者的本地优先写作平台，包含前端编辑界面、FastAPI 后端、AI 辅助写作、角色与大纲管理、写作统计、提示词管理和长篇生成流程。

## 版本信息

- 当前版本：v3.0.0
- 发布日期：2026年6月1日
- 系统作者：OdeliaLan
- Git 仓库：https://github.com/Odelialan/novel_edit.git
- 版本定位：长篇写作流程、安全配置和本地运行结构升级版

## 版本3.0修改摘要

### 长篇生成流程

- 新增长篇生成后端接口：项目蓝图、批量章节设计、章节细纲、章节草稿、章节记忆和一致性检查。
- 新增 `LongformGeneratorPanel` 前端面板，接入长篇规划与章节生成工作流。
- 新增 `novel_repo/ai_prompts/longform.py`，并在提示词聚合模块中注册长篇提示词类型。
- 长篇生成服务会读取小说配置、角色、大纲、摘要、近期章节和长期记忆，生成上下文后调用 AI。

### AI配置与提示词系统

- 新增模型配置服务，支持按用户保存和切换 AI 模型配置。
- 移除硬编码 Gemini Key、ngrok token 和默认生产密钥，改为通过环境变量或用户配置读取。
- 新增提示词库服务和提示词配置服务，支持默认提示词、用户覆盖提示词和分类读取。
- 保留并上传 `novel_repo/ai_prompts/` 下的系统提示词文件，作为系统运行必需资源。

### 安全与数据隔离

- 新增安全路径工具，降低路径穿越和越权读取风险。
- 用户数据、密钥、运行日志、数据库、小说正文和生成内容默认不上传仓库。
- 新增初始化管理员 token 配置，生产环境要求显式设置 `SECRET_KEY`。
- 后端小说仓库路径改为基于项目根目录解析，减少不同启动目录造成的路径偏移。

### 写作与编辑体验

- 新增 Markdown 富文本编辑组件，并接入章节编辑器。
- 优化章节编辑、角色管理、大纲管理、AI 侧边栏和写作统计相关组件。
- 新增灵感库保存、列表、搜索、详情和删除接口。
- 更新全局写作追踪、写作日历、统计面板和仪表盘交互。

### 架构清理

- 移除 ngrok/tunnel 相关接口、服务和脚本。
- 移除旧版重排服务和前端重排面板。
- 更新 Docker、Next.js、环境变量样例和启动脚本配置。

## 上传范围

本版本上传范围包括：

- 后端应用代码：`backend/app/`
- 前端应用代码：`frontend/`
- 系统提示词：`novel_repo/ai_prompts/`
- 默认全局配置：`novel_repo/global_config.json`
- Docker 与环境样例：`docker-compose.yml`、`env.example`
- 启动脚本：`start.ps1`

本版本忽略范围包括：

- 虚拟环境：`venv/`、`.venv/`
- 依赖缓存：`node_modules/`、`.next/`、`__pycache__/`
- 敏感信息：`.env`、`secrets/`、`ai_keys.json`、`users.json`
- 运行数据：日志、SQLite 数据库、用户写作目标、小说正文和生成内容
- 大文件资料：`资料/`、`backup/`
- 非发布资料：`docs/`、`backend/tests/`

## 技术栈

- 后端：FastAPI、Python 3.10+、Uvicorn、Pydantic
- 前端：Next.js、React、TypeScript、Ant Design、Tailwind CSS、Monaco Editor
- 存储：本地文件系统、SQLite
- AI：OpenAI 兼容接口、Gemini、本地或自定义模型配置

## 本地运行

### 后端

```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy ..\env.example ..\.env
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 前端

```powershell
cd frontend
npm install
npm run dev
```

默认前端地址为 `http://localhost:3000`，后端地址为 `http://localhost:8000`。

## 环境变量要点

- `SECRET_KEY`：生产环境必须设置，不能使用示例值。
- `ADMIN_SETUP_TOKEN`：初始化首个管理员账号时使用。
- `OPENAI_API_KEY` / `GEMINI_API_KEY`：按实际模型提供商设置。
- `NOVEL_REPO_PATH`：小说仓库路径，默认指向项目根目录下的 `novel_repo`。
- `ALLOWED_ORIGINS`：前端访问来源，多个地址用英文逗号分隔。

## Git标注

版本3.0对应 Git 标签：`v3.0.0`。
