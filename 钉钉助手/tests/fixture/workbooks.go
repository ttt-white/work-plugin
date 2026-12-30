//go:build ignore

// Regenerate with go run -C worker ../tests/fixture/workbooks.go. Only synthetic examples.
package main

import (
	"fmt"
	"path/filepath"

	"github.com/xuri/excelize/v2"
)

func must(e error) {
	if e != nil {
		panic(e)
	}
}
func save(name string, rows ...[][]any) {
	f := excelize.NewFile()
	defer f.Close()
	for i, table := range rows {
		sheet := []string{"问题清单", "回归测试", "基础数据"}[i]
		if i == 0 {
			must(f.SetSheetName("Sheet1", sheet))
		} else {
			_, e := f.NewSheet(sheet)
			must(e)
		}
		for j, row := range table {
			must(f.SetSheetRow(sheet, fmt.Sprint("A", j+1), &row))
		}
	}
	must(f.SaveAs(filepath.Join("../tests/fixture", name+".xlsx")))
}
func main() {
	save("issues", [][]any{
		{"移动端体验回归"}, {}, {"问题编号", "问题描述", "责任人", "状态", "优先级", "截止日期", "当前渲染示例", "建议值（修订版）"},
		{"APP-021", "导出月报时丢失筛选条件", "程安", "待处理", "P1", "2027-01-06", "全部月份，所有部门", "保留当前选中的月份和部门"},
		{"APP-022", "个人中心头像更新后仍显示旧图", "", "待跟进", "P2"},
		{"APP-023", "客户列表无法返回上一页", "李欣", "待处理", "P1"},
		{"APP-024", "复制链接时出现重复提示", "程安", "已解决", "P0"},
		{"APP-025", "核对深色模式下的按钮对比度", "程安", "待复核", "P3"},
	}, [][]any{{"ID", "Title", "Assignee", "Status", "Priority", "Due Date"}, {"APP-031", "登录后偶现消息加载失败", "@程安、林夏", "Open", "P0", 46388}, {"APP-032", "切换组织后列表未刷新", "安安", "处理中", "高"}}, [][]any{{"名称", "状态", "备注"}, {"无关的参考资料", "启用", "不应收集"}})
	save("drive", [][]any{{"问题分类", "建议处理方式", "原表行号", "人工核对结论"}, {"日期格式", "统一报表中的日期格式", 19, ""}, {"筛选条件", "确认多选状态能否保留", 27, "已处理"}})
	save("empty", [][]any{{"名称", "状态", "编号"}, {"无关内容", "启用", "12"}})
}
