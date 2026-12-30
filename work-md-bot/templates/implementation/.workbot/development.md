---
schema: 1
kind: workflow
id: implement_feature
name: 需求、实现和验证
task_type: implementation
steps:
  - id: requirements
    role: developer
    prompt: 在 docs/requirements.md 写清需求、边界和验收标准。
    needs: []
    verification:
      artifacts:
        - path: docs/requirements.md
          nonempty: true
          format: markdown
      manual: true
  - id: implement
    role: developer
    prompt: 根据已经人工确认的 docs/requirements.md 实现变更。
    needs: [requirements]
    retry:
      max_retries: 1
      repair: fix_implementation
    verification:
      commands:
        - argv: [git, diff, --check]
          timeout_seconds: 60
  - id: validate
    role: tester
    prompt: 检查实现和测试结果，写入 docs/validation.md。按项目实际技术栈运行必要的测试。
    needs: [implement]
    verification:
      artifacts:
        - path: docs/validation.md
          nonempty: true
          format: markdown
      manual: true
repairs:
  - id: fix_implementation
    role: developer
    prompt: 根据失败的执行或验收证据修复本次实现，保留已确认需求；只处理导致失败的项目，并回报修复内容。
    verification:
      commands:
        - argv: [git, diff, --check]
          timeout_seconds: 60
---
模板中的 git diff --check 仅检查差异格式。采用前应按项目补充真正的构建、单测等 argv；修改后重新预览确认。
