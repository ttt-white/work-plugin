package messages

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // Windows installations may not have a system IANA database.
)

// The editor preview and the background runner use exactly the same calendar.
// Five-field cron and the supported RRULE subset both compile to these sets.
type automationSchedule struct {
	minutes, hours, days, months, weekdays cronField
	location                               *time.Location
	fixed                                  bool
}

type cronField struct {
	values     [60]bool
	restricted bool // determined by the presence of a star, even for */n
	count      int
}

var cronMonths = []string{"", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"}
var cronDays = []string{"SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"}

func cronNumber(text string, names []string) int {
	for i, name := range names {
		if name != "" && (text == name || len(names) == 7 && text == name[:2]) {
			return i
		}
	}
	if text == "" || strings.Trim(text, "0123456789") != "" {
		return -1
	}
	n, err := strconv.Atoi(text)
	if err != nil {
		return -1
	}
	return n
}

func readCronField(raw, label string, min, max int, names []string) (cronField, error) {
	f := cronField{restricted: true}
	invalid := fmt.Errorf("Cron 的%s字段无效，请检查范围、列表和步长", label)
	width := max - min + 1
	weekday := len(names) == 7
	if weekday {
		width = 7
	}
	for _, term := range strings.Split(raw, ",") {
		part, stepText, stepped := strings.Cut(term, "/")
		step := 1
		if stepped {
			step = cronNumber(stepText, nil)
			if step < 1 || step > width {
				return f, invalid
			}
		}
		start, end := min, max
		if part == "*" {
			f.restricted = false
		} else {
			left, right, span := strings.Cut(part, "-")
			start = cronNumber(left, names)
			if span {
				end = cronNumber(right, names)
				if weekday && start > 0 && (right == "SUN" || right == "SU") {
					end = 7
				}
			} else if !stepped {
				end = start
			}
		}
		if start < min || end > max || start > end {
			return f, invalid
		}
		for i := start; i <= end; i += step {
			v := i
			if weekday && v == 7 {
				v = 0
			}
			if !f.values[v] {
				f.count++
				f.values[v] = true
			}
		}
	}
	return f, nil
}

func rruleCron(expression string) ([]string, error) {
	parts := map[string]string{}
	for _, pair := range strings.Split(strings.TrimPrefix(expression, "RRULE:"), ";") {
		if pair == "" {
			continue
		}
		k, v, ok := strings.Cut(pair, "=")
		if !ok || v == "" || parts[k] != "" {
			return nil, errors.New("RRULE 字段缺失或重复")
		}
		parts[k] = v
	}
	freq := parts["FREQ"]
	if freq != "HOURLY" && freq != "DAILY" && freq != "WEEKLY" {
		return nil, errors.New("RRULE 频率仅支持 HOURLY、DAILY 和 WEEKLY")
	}
	for k, v := range parts {
		switch {
		case k == "FREQ", k == "BYMINUTE", k == "BYHOUR" && freq != "HOURLY", k == "BYDAY" && freq == "WEEKLY":
		case k == "INTERVAL" && v == "1", k == "BYSECOND" && v == "0", k == "WKST" && validWeekdayCode(v):
		default:
			return nil, fmt.Errorf("此规则不支持 RRULE 字段 %.48s", k)
		}
	}
	minute, hour, days := "0", "9", "*"
	if m, ok := parts["BYMINUTE"]; ok {
		if n := cronNumber(m, nil); n < 0 || n > 59 {
			return nil, errors.New("RRULE 分钟应在 0 到 59 之间")
		}
		minute = m
	}
	if freq == "HOURLY" {
		hour = "*"
	} else if h, ok := parts["BYHOUR"]; ok {
		if n := cronNumber(h, nil); n < 0 || n > 23 {
			return nil, errors.New("RRULE 小时应在 0 到 23 之间")
		}
		hour = h
	}
	if freq == "WEEKLY" {
		days = parts["BYDAY"]
		for _, code := range strings.Split(days, ",") {
			if !validWeekdayCode(code) {
				return nil, errors.New("每周规则的 BYDAY 需指定星期，例如 MO,FR")
			}
		}
	}
	return []string{minute, hour, "*", "*", days}, nil
}

func validWeekdayCode(code string) bool {
	n := cronNumber(code, cronDays)
	return n >= 0 && n < 7 && code == cronDays[n][:2]
}

func parseAutomationSchedule(rule, timezone string) (automationSchedule, error) {
	var s automationSchedule
	if len(rule) > 2048 {
		return s, errors.New("计划表达式不能超过 2048 字节")
	}
	s.location = time.Local
	if timezone != "" {
		if len(timezone) > 128 {
			return s, errors.New("时区名称过长")
		}
		location, err := time.LoadLocation(timezone)
		if err != nil {
			return s, errors.New("时区无效，请使用本机时区或 IANA 时区名称")
		}
		s.location = location
	}
	rule = strings.ToUpper(strings.TrimSpace(rule))
	fields := strings.Fields(rule)
	if strings.Contains(rule, "=") {
		var err error
		fields, err = rruleCron(rule)
		if err != nil {
			return s, err
		}
	}
	if len(fields) != 5 {
		return s, errors.New("请输入五段 Cron 表达式（分、时、日、月、星期）或 RRULE")
	}
	for i, spec := range []struct {
		dst      *cronField
		label    string
		min, max int
		names    []string
	}{
		{&s.minutes, "分钟", 0, 59, nil}, {&s.hours, "小时", 0, 23, nil}, {&s.days, "日", 1, 31, nil}, {&s.months, "月", 1, 12, cronMonths}, {&s.weekdays, "星期", 0, 7, cronDays},
	} {
		f, err := readCronField(fields[i], spec.label, spec.min, spec.max, spec.names)
		if err != nil {
			return s, err
		}
		*spec.dst = f
	}
	adjacent := false
	for i := 0; i < 24; i++ {
		if s.hours.values[i] && s.hours.values[(i+1)%24] {
			adjacent = true
			break
		}
	}
	s.fixed = s.hours.restricted && (s.minutes.restricted || s.minutes.count < 60 && !adjacent)
	return s, nil
}

func (s *automationSchedule) matchesDate(t time.Time) bool {
	if !s.months.values[t.Month()] {
		return false
	}
	day, weekday := s.days.values[t.Day()], s.weekdays.values[t.Weekday()]
	if s.days.restricted && s.weekdays.restricted {
		return day || weekday
	}
	return day && weekday
}

// Fixed wall-clock times run once at the first occurrence of a repeated hour.
// When the clock jumps forward, shift nonexistent times by the actual gap.
func wallInstant(wall time.Time, location *time.Location, before, after int) time.Time {
	a := wall.Add(-time.Duration(before) * time.Second)
	if before != after {
		_, offset := a.In(location).Zone()
		if offset != before && after < before {
			return wall.Add(-time.Duration(after) * time.Second)
		}
		if offset != before && after > before {
			b := wall.Add(-time.Duration(after) * time.Second)
			if _, o := b.In(location).Zone(); o == after {
				return b
			}
		}
	}
	return a
}

// Forward is strict, backward inclusive. Nine years span the longest leap-day
// gap across a non-leap century. Skip impossible dates before scanning hours.
func (s *automationSchedule) occurrence(anchor time.Time, forward bool) (time.Time, error) {
	const limit = 9 * 366
	step := 1
	if !forward {
		step = -1
	}
	if !s.fixed {
		cursor := anchor.UTC().Truncate(time.Minute)
		if forward {
			cursor = cursor.Add(time.Minute)
		}
		for remaining := limit * 1440; remaining > 0; {
			if cursor.Hour() == 0 && cursor.Minute() == 0 && forward || cursor.Hour() == 23 && cursor.Minute() == 59 && !forward {
				if !s.matchesDate(cursor) && !s.matchesDate(cursor.AddDate(0, 0, -1)) && !s.matchesDate(cursor.AddDate(0, 0, 1)) {
					cursor = cursor.AddDate(0, 0, step)
					remaining -= 1440
					continue
				}
			}
			t := cursor.In(s.location)
			if s.matchesDate(t) && s.hours.values[t.Hour()] && s.minutes.values[t.Minute()] {
				return t, nil
			}
			cursor = cursor.Add(time.Duration(step) * time.Minute)
			remaining--
		}
	} else {
		year, month, day := anchor.In(s.location).Date()
		date := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
		if forward {
			date = date.AddDate(0, 0, -1)
		}
		var nearest time.Time
		for i := 0; i < limit; i++ {
			if s.matchesDate(date) {
				_, before := date.Add(-24 * time.Hour).In(s.location).Zone()
				_, after := date.Add(48 * time.Hour).In(s.location).Zone()
				for h := 0; h < 24; h++ {
					if !s.hours.values[h] {
						continue
					}
					for m := 0; m < 60; m++ {
						if !s.minutes.values[m] {
							continue
						}
						t := wallInstant(date.Add(time.Duration(60*h+m)*time.Minute), s.location, before, after)
						if t.After(anchor) == forward && (nearest.IsZero() || forward && t.Before(nearest) || !forward && t.After(nearest)) {
							nearest = t
						}
					}
				}
			}
			if !nearest.IsZero() && (!forward || i > 0) {
				return nearest.In(s.location), nil
			}
			date = date.AddDate(0, 0, step)
		}
	}
	return time.Time{}, errors.New("计划中没有可执行的日期，请检查月份和日期")
}

// AutomationOccurrences also makes the picker preview independently testable.
func AutomationOccurrences(rule, timezone string, after time.Time, count int) ([]int64, error) {
	if count < 1 || count > 10 {
		return nil, errors.New("预览次数应为 1 到 10")
	}
	schedule, err := parseAutomationSchedule(rule, timezone)
	if err != nil {
		return nil, err
	}
	dates := make([]int64, 0, count)
	for i := 0; i < count; i++ {
		after, err = schedule.occurrence(after, true)
		if err != nil {
			return nil, err
		}
		dates = append(dates, after.UnixMilli())
	}
	return dates, nil
}
