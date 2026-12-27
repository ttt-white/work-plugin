package desk

import (
	"strings"
	"testing"
	"time"
)

// A fixed Wednesday just before a year boundary, independent of host time.
var anchor = time.Date(2026, 12, 30, 11, 20, 30, 0, time.FixedZone("CST", 8*3600))

func dateAt(k, h, m int) int64            { return at(anchor.AddDate(0, 0, k), h, m).UnixMilli() }
func parse(t string, mode string) []Draft { v, _ := extract(t, readDetails(t), mode, anchor); return v }

func TestRequests(t *testing.T) {
	tests := []struct {
		in, subject string
		due         int64
		rank        int
	}{
		{"@陈安 紧急！请在今天 17:00 前确认新版上线清单。", "确认新版上线清单", dateAt(0, 17, 0), 40},
		{"请三天后下午两点十五分回访客户", "回访客户", dateAt(3, 14, 15), 20},
		{"请明天前端提交报告", "前端提交报告", dateAt(1, 18, 0), 20},
		{"麻烦明天下午三点前把交互稿发给我。", "把交互稿发给我", dateAt(1, 15, 0), 20},
		{"下周一早上九点半之前请回访客户", "回访客户", dateAt(5, 9, 30), 20},
		{"P1 请于周五上午十点一刻提交清单", "提交清单", dateAt(2, 10, 15), 30},
		{"请在 1月2日 下班前核实材料", "核实材料", dateAt(3, 18, 0), 20},
		{"不急，后天中午 1:15 前回复邮件", "回复邮件", dateAt(2, 13, 15), 10},
		{"请在十分钟内确认付款", "确认付款", dateAt(0, 11, 30), 20},
		{"待办：2027-01-05 09:00 前安排培训", "安排培训", dateAt(6, 9, 0), 20},
		{"审批已完成，麻烦明天再核对报价。", "再核对报价", dateAt(1, 18, 0), 20},
		{"请检查 1.2.3 版本问题", "检查 1.2.3 版本问题", 0, 20},
		{"请确认 v2.1 发布窗口", "确认 v2.1 发布窗口", 0, 20},
		{"请核对 2.5 元扣款", "核对 2.5 元扣款", 0, 20},
		{"请确认 2027-02-29 的排期", "确认 2027-02-29 的排期", 0, 20},
		{"反馈：页面一直闪退", "跟进页面一直闪退", 0, 20},
		{"请核实这一点", "核实这一点", 0, 20},
		{"客户反馈：登录后卡死", "跟进登录后卡死", 0, 20},
		{"请把核验结果明早九点前发给我", "把核验结果发给我", dateAt(1, 9, 0), 20},
	}
	for _, tt := range tests {
		t.Run(tt.in, func(t *testing.T) {
			got := parse(tt.in, "smart")
			want := Draft{Title: tt.subject, Due: tt.due, Priority: tt.rank}
			if len(got) != 1 || got[0] != want {
				t.Fatalf("want %+v, got %+v", want, got)
			}
		})
	}
}
func TestIgnore(t *testing.T) {
	for _, s := range []string{"辛苦大家了。", "麻烦了！", "辛苦你了，谢谢！", "收到，辛苦了", "收到，谢谢", "已经处理好了，辛苦你了。", "待办：项目已取消", "请勿回复", "不用再发给我了", "任务：已完成", "明天下雨", "今天很冷", "请不要再联系客户", "明天的会议取消了", "> 麻烦提交清单\n已经提交", "仅供参考，反馈已处理", "群资料有更新", "@小星 辛苦了！", ""} {
		if result := parse(s, "smart"); len(result) > 0 {
			t.Errorf("%q created %+v", s, result)
		}
	}
	if result := parse("请明天提交报告", "inbox"); len(result) != 0 {
		t.Fatal(result)
	}
	if result := parse("已处理。", "all"); len(result) != 1 {
		t.Fatal(result)
	}
}
func TestOneTaskPerMessage(t *testing.T) {
	for _, sample := range []string{"收到。\n稍后处理。", "电话：13800000000\n邮箱：example@domain.test", "紧急：需要协助\n明天确认报价\n反馈跟进结果"} {
		got := parse(sample, "all")
		if len(got) != 1 || strings.Contains(got[0].Title, "13800000000") || strings.Contains(got[0].Title, "domain.test") {
			t.Fatal(got)
		}
	}
}
func TestActionList(t *testing.T) {
	const msg = "紧急！请在明天下午三点前完成以下任务：\n1. 确认售后方案\n2、更新文档\n3、更新文档\n- 周五中午回复客户\n- 已完成报价\n> 已引用的消息：请发送合同"
	list := parse(msg, "smart")
	if len(list) != 3 {
		t.Fatalf("%+v", list)
	}
	for i, title := range []string{"确认售后方案", "更新文档", "回复客户"} {
		d := list[i]
		due := dateAt(1, 15, 0)
		if i == 2 {
			due = dateAt(2, 12, 0)
		}
		if d.Title != title || d.Priority != 40 || d.Due != due {
			t.Errorf("draft %d: %+v", i, d)
		}
	}
}
func TestCustomerCard(t *testing.T) {
	const msg = "姓名：郑可\n公司：星海示例\n手机号：13800000000\n邮箱：demo@example.com\n需求：请安排续费演示\n回访时间：明天下午四点半\n优先级：高"
	if fields := readDetails(msg); len(fields) != 7 || fields[2] != (Detail{Label: "电话", Value: "13800000000"}) {
		t.Fatal(fields)
	}
	for _, mode := range []string{"smart", "all"} {
		for _, text := range []string{msg, strings.ReplaceAll(msg, "\n", "，"), strings.ReplaceAll(msg, "\n", "；"), strings.ReplaceAll(msg, "\n", " ")} {
			got := parse(text, mode)
			if len(got) != 1 || got[0] != (Draft{Title: "安排续费演示", Due: dateAt(1, 16, 30), Priority: 30}) {
				t.Errorf("%q: %+v", text, got)
			}
		}
	}
	if got := parse(msg+"\n状态：已解决", "smart"); len(got) > 0 {
		t.Error(got)
	}
	if got := parse("联系人：蒋琪\n联系方式：demo@example.com", "smart"); len(got) != 1 || strings.Contains(got[0].Title, "@") {
		t.Error(got)
	}
	if got := parse("客户：南星\n电话：13900000000\n麻烦后天联系确认续费", "smart"); len(got) != 1 || got[0].Due != dateAt(2, 18, 0) || got[0].Title != "联系确认续费" {
		t.Error(got)
	}
}

func FuzzMessageDraft(f *testing.F) {
	for _, txt := range []string{"待办：请处理问题", "明天14:00 之前送达", "\x00", "\n", "\u2028", "用户：李四；电话：10086；需求：联系我"} {
		f.Add(txt)
	}
	f.Fuzz(func(t *testing.T, txt string) {
		if len(txt) > 8000 {
			return
		}
		for _, mode := range []string{"smart", "all"} {
			drafts := parse(txt, mode)
			if len(drafts) > 8 {
				t.Error(len(drafts))
			}
			for _, item := range drafts {
				if err := item.validate(); err != nil {
					t.Errorf("%+v %v", item, err)
				}
			}
		}
	})
}
