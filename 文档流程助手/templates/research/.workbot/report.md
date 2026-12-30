---
schema: 1
kind: workflow
id: research_report
name: 调研与方案报告
task_type: research
steps:
  - id: research
    role: researcher
    prompt: 根据目标收集资料，创建 docs/research.md，列出可核实的来源与不确定项。
    needs: []
    verification:
      artifacts:
        - path: docs/research.md
          nonempty: true
          format: markdown
  - id: report
    role: reviewer
    prompt: 审阅 docs/research.md，创建 docs/report.md，比较方案、风险、实施步骤和待决事项。
    needs: [research]
    verification:
      artifacts:
        - path: docs/report.md
          nonempty: true
          format: markdown
      manual: true
---
先完成资料收集，再形成供用户判断的方案报告。人工检查内容准确性和来源质量；文件存在不能证明研究结论正确。
