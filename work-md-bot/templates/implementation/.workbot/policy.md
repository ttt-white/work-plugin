---
schema: 1
kind: policy
id: project_policy
name: 开发与验收
max_tasks: 8
concurrency: 2
allow_commands: true
permissions: [edit]
---
遵守项目自身 AGENTS.md。保留其他未提交改动。不提交、推送或部署。只能执行确认计划中的命令验收。
