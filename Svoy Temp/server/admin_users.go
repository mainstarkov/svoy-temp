package main

import (
	"slices"
	"strings"
	"time"
)

func (a *App) adminUserDetails(c *Request) {
	user := a.userByID(c.URL.Query().Get("id"))
	if !truth(user["lineId"]) {
		fail(404, "Профиль не найден")
	}
	bookings, history := []M{}, []M{}
	now := time.Now()
	for _, booking := range a.listBookings(user) {
		peer := booking["coachId"]
		if peer == user["id"] {
			peer = booking["athleteId"]
		}
		booking["partnerName"] = a.userByID(str(peer))["name"]
		if bookingTime(booking["time"]).After(now) && (booking["status"] == "pending" || booking["status"] == "confirmed") {
			bookings = append(bookings, booking)
		} else {
			history = append(history, booking)
		}
	}
	slices.SortStableFunc(bookings, func(left, right M) int {
		return bookingTime(left["time"]).Compare(bookingTime(right["time"]))
	})
	role, canAdd := "coach", false
	if user["role"] == "coach" {
		role = "athlete"
	}
	canAdd = a.profileFor(str(user["lineId"]), role) == nil
	slices.SortStableFunc(history, func(left, right M) int {
		return bookingTime(right["time"]).Compare(bookingTime(left["time"]))
	})
	profiles := []M{}
	for _, entry := range a.profiles(str(user["lineId"])) {
		profiles = append(profiles, M{"id": entry["id"], "role": entry["role"], "profileNumber": entry["profileNumber"]})
	}
	card := adminUserCard(user)
	card["hasPhoto"] = truth(user["photo"])
	for _, field := range []string{"createdAt", "birthYear", "lastSeen"} {
		card[field] = user[field]
	}
	result := M{"privacy": a.privacyDetails(str(user["lineId"])), "user": card, "bookings": bookings, "history": history[:min(20, len(history))],
		"historyTotal": len(history), "profiles": profiles, "addRole": role, "canAdd": canAdd}
	if user["role"] == "coach" && truth(user["coach"]) {
		result["viewers7d"] = a.coachStats(user)["viewers"]
	}
	c.json(result, 200)
}

func (a *App) adminChatBookings(athleteID, coachID string) []M {
	result := []M{}
	now := time.Now()
	for _, item := range rows(a.db["bookings"]) {
		if item["athleteId"] != athleteID || item["coachId"] != coachID ||
			!bookingTime(item["time"]).After(now) || (item["status"] != "pending" && item["status"] != "confirmed") {
			continue
		}
		result = append(result, M{"id": item["id"], "time": item["time"], "status": item["status"], "version": item["version"], "details": item["adminDetails"]})
	}
	slices.SortStableFunc(result, func(l, r M) int { return bookingTime(l["time"]).Compare(bookingTime(r["time"])) })
	return result
}

// Used only by the administrator-only conversation view.
func (a *App) adminTrainingVisits(athleteID, coachID string) []M {
	now := time.Now()
	bookings := []M{}
	for _, booking := range rows(a.db["bookings"]) {
		if booking["athleteId"] == athleteID && (coachID == "" || booking["coachId"] == coachID) &&
			booking["status"] == "confirmed" && (activeVisit(booking, now) || truth(booking["checkedAt"])) {
			bookings = append(bookings, booking)
		}
	}
	slices.SortStableFunc(bookings, func(left, right M) int {
		return bookingTime(right["time"]).Compare(bookingTime(left["time"]))
	})
	cards := []M{}
	for _, booking := range bookings[:min(20, len(bookings))] {
		card := a.visitCard(booking, activeVisit(booking, now))
		coach := a.userByID(str(booking["coachId"]))
		card["coachName"] = first(booking["supportCoachName"], a.chatContact(coach)["fullName"], "Тренер")
		cards = append(cards, card)
	}
	return cards
}

func (a *App) moderateProfile(c *Request) {
	target := a.userByID(str(c.Input["id"]))
	lineID := str(target["lineId"])
	if lineID == "" {
		fail(404, "Профиль не найден")
	}
	users := slices.Clone(rows(a.db["users"]))
	switch str(c.Input["action"]) {
	case "add":
		role := str(c.Input["role"])
		if role != "coach" && role != "athlete" {
			fail(400, "Укажите тип анкеты")
		}
		if a.profileFor(lineID, role) != nil {
			fail(409, "Такая анкета уже есть")
		}
		names := nameFields(target)
		profile := M{"id": id(), "lineId": lineID, "role": role, "createdAt": target["createdAt"],
			"name": target["name"], "firstName": names["firstName"], "lastName": names["lastName"],
			"patronymic": names["patronymic"], "needsAthleteProfile": role == "athlete"}
		users = append(users, profile)
	case "archive", "restore":
		if target["role"] != "coach" || !truth(target["coach"]) {
			fail(400, "Действие доступно для заполненной анкеты тренера")
		}
		prior := reviewOf(target)
		if !integer(c.Input["version"]) || num(prior["version"]) != num(c.Input["version"]) {
			fail(409, "Анкета обновилась. Откройте её заново.")
		}
		restore := c.Input["action"] == "restore"
		if restore != (prior["status"] == "archived") {
			fail(409, "Анкета уже изменилась")
		}
		status := "archived"
		if restore {
			status = "pending"
		}
		index := slices.IndexFunc(users, func(user M) bool { return user["id"] == target["id"] })
		updated := copyMap(target)
		updated["review"] = M{"status": status, "version": num(prior["version"]) + 1, "time": nowMS()}
		users[index] = updated
	default:
		fail(400, "Неизвестное действие")
	}
	next := copyMap(a.db)
	next["users"] = users
	a.save(next)
	c.json(M{}, 200)
}

func (a *App) moderateBooking(c *Request) {
	records := slices.Clone(rows(a.db["bookings"]))
	index := slices.IndexFunc(records, func(item M) bool { return item["id"] == str(c.Input["id"]) })
	if index < 0 {
		fail(404, "Тренировка не найдена")
	}
	old := records[index]
	if !integer(c.Input["version"]) || num(c.Input["version"]) != num(old["version"]) {
		fail(409, "Тренировка обновилась. Откройте её заново.")
	}
	now := time.Now()
	if !bookingTime(old["time"]).After(now) || (old["status"] != "pending" && old["status"] != "confirmed") {
		fail(409, "Изменить можно только предстоящую тренировку")
	}
	reason := strings.TrimSpace(str(c.Input["reason"]))
	if reason == "" || chatTextLength(reason) > 300 {
		fail(400, "Укажите причину до 300 символов")
	}
	requestedBy := str(c.Input["requestedBy"])
	requester := ""
	switch requestedBy {
	case "":
	case "athlete", "coach":
		person := a.userByID(str(old[requestedBy+"Id"]))
		requester = str(person["name"])
		if requester == "" {
			fail(400, "Участник тренировки не найден")
		}
	default:
		fail(400, "Выберите, кто попросил изменить тренировку")
	}
	if truth(old["checkedAt"]) {
		fail(409, "Занятие уже началось")
	}
	item := copyMap(old)
	message := "Администратор отменил тренировку."
	switch str(c.Input["action"]) {
	case "cancel":
		item["status"] = "cancelled"
	case "move", "edit":
		when := bookingTime(c.Input["time"])
		if !when.After(now) {
			fail(400, "Укажите дату и время в будущем")
		}
		moved := !when.Equal(bookingTime(old["time"])) && (c.Input["action"] == "move" ||
			when.Unix()/60 != bookingTime(old["time"]).Unix()/60)
		details := strings.TrimSpace(str(c.Input["details"]))
		if chatTextLength(details) > 600 {
			fail(400, "Сократите детали до 600 символов")
		}
		if c.Input["action"] == "edit" && !moved && details == str(old["adminDetails"]) {
			fail(400, "Измените время или детали тренировки")
		}
		if moved {
			requireSlot(when)
			item["time"] = when.Format(time.RFC3339)
			delete(item, "checkedAt")
			item["durationMinutes"] = 120
			for _, other := range records {
				if !sameGroup(item, other) && other["id"] != old["id"] && other["status"] == "confirmed" &&
					(other["coachId"] == old["coachId"] || other["athleteId"] == old["athleteId"]) &&
					when.Sub(bookingTime(other["time"])).Abs() < 150*time.Minute {
					fail(409, "Это время уже занято")
				}
			}
			item["time"] = when.UTC().Format("2006-01-02T15:04:05.000Z")
			item["previous"] = M{"time": old["time"], "price": old["price"]}
			if item["status"] == "pending" {
				item["agreed"] = []any{}
			}
			message = "Администратор перенёс тренировку на " + when.In(time.FixedZone("MSK", 10800)).Format("02.01.2006 в 15:04") + " по Москве."
		} else {
			message = "Администратор обновил детали тренировки."
		}
		if c.Input["action"] == "edit" && details != str(old["adminDetails"]) {
			if details == "" {
				delete(item, "adminDetails")
				message += " Дополнительные детали удалены."
			} else {
				item["adminDetails"] = details
				message += " Детали: " + details + "."
			}
		}
	default:
		fail(400, "Неизвестное действие")
	}
	item["version"] = num(old["version"]) + 1
	item["adminChange"] = M{"by": c.Access["lineId"], "time": nowMS(), "reason": reason, "requestedBy": requestedBy}
	records[index] = item
	next := copyMap(a.db)
	next["bookings"] = records
	participants := []string{str(item["athleteId"]), str(item["coachId"])}
	event := message
	if requester != "" {
		event += " По просьбе участника: " + requester + "."
	}
	event += " Причина: " + reason
	athlete, coach := a.userByID(participants[0]), a.userByID(participants[1])
	if athlete != nil && coach != nil {
		next["conversations"] = a.appendChatMessage(athlete, coach, M{"id": id(), "sender": "admin", "senderName": "Администратор", "admin": true, "notice": true, "text": event, "time": nowMS()})
	}
	for _, userID := range participants {
		appendChatNotice(next, userID, event)
	}
	a.save(next)
	a.signalChat(participants...)
	for _, userID := range participants {
		a.notifyPush(userID, message, "cabinet")
	}
	c.json(M{}, 200)
}
