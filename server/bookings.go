package main

import (
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf16"
)

const bookingAmountError = "Выберите будущее время и цену от 0 до 100 000 ₽"

func bookingTime(value any) time.Time {
	text := str(value)
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02T15:04Z07:00"} {
		if parsed, err := time.Parse(layout, text); err == nil {
			return parsed
		}
	}
	return time.Time{}
}

func bookingAmount(value any) (int, bool) {
	if !integer(value) {
		return 0, false
	}
	n := num(value)
	if n < 0 || n > 100000 {
		return 0, false
	}
	return int(n), true
}

func bookingTerms(value, amount any, now time.Time) (string, int) {
	when := bookingTime(value)
	price, valid := bookingAmount(amount)
	if !when.After(now) || !valid {
		fail(http.StatusBadRequest, bookingAmountError)
	}
	return when.UTC().Format("2006-01-02T15:04:05.000Z"), price
}

func bookingParticipant(booking M, userID string) bool {
	return userID != "" && (booking["athleteId"] == userID || booking["coachId"] == userID)
}

func bookingStatus(booking M, now time.Time) string {
	status := str(booking["status"])
	when := bookingTime(booking["time"])
	if status == "pending" && !when.IsZero() && !when.After(now) {
		return "expired"
	}
	return status
}

func (a *App) listBookings(user M) []M {
	result := []M{}
	userID := str(user["id"])
	records := rows(a.db["bookings"])
	now := time.Now()
	for i := len(records) - 1; i >= 0; i-- {
		item := records[i]
		if !bookingParticipant(item, userID) {
			continue
		}
		booking := copyMap(item)
		booking["status"] = bookingStatus(item, now)
		trainer := obj(a.userByID(str(item["coachId"]))["coach"])
		if trainer != nil {
			booking["coach"] = M{"name": trainer["name"], "sport": trainer["sport"], "place": trainer["place"]}
		}
		result = append(result, booking)
	}
	return result
}

func (a *App) visibleRequests(user M) []M {
	result := []M{}
	if user == nil {
		return result
	}
	bookings := rows(a.db["bookings"])
	requests := rows(a.db["trainingRequests"])
	now := time.Now()
	for i := len(requests) - 1; i >= 0; i-- {
		request := requests[i]
		if user["role"] == "athlete" {
			if request["athleteId"] != user["id"] {
				continue
			}
		} else if request["status"] != "open" || request["athleteId"] == user["id"] ||
			(truth(user["lineId"]) && request["lineId"] == user["lineId"]) {
			continue
		}
		projected := copyMap(request)
		delete(projected, "lineId")
		projected["offered"] = false
		for _, booking := range bookings {
			if booking["requestId"] == request["id"] && booking["coachId"] == user["id"] && bookingStatus(booking, now) == "pending" {
				projected["offered"] = true
				break
			}
		}
		result = append(result, projected)
	}
	return result
}

func bookingDescription(input M) (string, int, bool) {
	description := strings.TrimSpace(str(input["description"]))
	budget, valid := bookingAmount(input["budget"])
	return description, budget, valid && description != "" && len(utf16.Encode([]rune(description))) <= 600
}

func (a *App) createTrainingRequest(user, input M) {
	sport, metro := strings.TrimSpace(str(input["sport"])), strings.TrimSpace(str(input["metro"]))
	description, budget, valid := bookingDescription(input)
	if !valid || !a.metro(metro) {
		fail(http.StatusBadRequest, "Проверьте вид спорта, метро, бюджет и описание")
	}
	catalog := a.catalog()
	hasSport := false
	for _, coach := range catalog {
		if coach["sport"] == sport {
			hasSport = true
			break
		}
	}
	if !hasSport {
		fail(http.StatusBadRequest, "Проверьте вид спорта, метро, бюджет и описание")
	}
	request := M{"id": id(), "athleteId": user["id"], "athleteName": user["name"], "sport": sport,
		"metro": metro, "description": description, "budget": budget, "status": "open"}
	if user["lineId"] != nil {
		request["lineId"] = user["lineId"]
	}
	next := copyMap(a.db)
	next["trainingRequests"] = append(append([]M{}, rows(a.db["trainingRequests"])...), request)
	a.save(next)
}

func bookingCancelRequestOffers(records []M, requestID, exceptID string, now time.Time) []M {
	next := append([]M{}, records...)
	for i, item := range records {
		if item["requestId"] == requestID && item["id"] != exceptID && bookingStatus(item, now) == "pending" {
			cancelled := copyMap(item)
			cancelled["status"] = "cancelled"
			cancelled["version"] = num(item["version"]) + 1
			next[i] = cancelled
		}
	}
	return next
}

func (a *App) manageTrainingRequest(user, input M) {
	requestID := str(input["id"])
	requests := append([]M{}, rows(a.db["trainingRequests"])...)
	index := -1
	for i, request := range requests {
		if request["id"] == requestID && request["athleteId"] == user["id"] {
			index = i
			break
		}
	}
	if index < 0 {
		fail(http.StatusNotFound, "Заявка не найдена")
	}
	updated := copyMap(requests[index])
	if updated["status"] != "open" {
		fail(http.StatusConflict, "Заявка уже закрыта для изменений")
	}
	next := copyMap(a.db)
	switch str(input["action"]) {
	case "edit":
		description, budget, valid := bookingDescription(input)
		if !valid {
			fail(http.StatusBadRequest, "Проверьте описание и бюджет")
		}
		updated["description"], updated["budget"] = description, budget
	case "close":
		updated["status"] = "closed"
		next["bookings"] = bookingCancelRequestOffers(rows(a.db["bookings"]), requestID, "", time.Now())
	default:
		fail(http.StatusBadRequest, "Действие недоступно")
	}
	requests[index] = updated
	next["trainingRequests"] = requests
	a.save(next)
}

func (a *App) makeTrainingOffer(user, input M) {
	var request M
	for _, item := range a.visibleRequests(user) {
		if item["id"] == str(input["id"]) {
			request = item
			break
		}
	}
	if request == nil {
		fail(http.StatusNotFound, "Карточка недоступна")
	}
	if incompleteCoach(user) || a.bookingCoachCard(str(user["id"])) == nil {
		fail(http.StatusBadRequest, "Сначала опубликуйте анкету тренера")
	}
	if sameProfileAccount(user, a.userByID(str(request["athleteId"]))) {
		fail(http.StatusForbidden, "Нельзя предложить тренировку самому себе")
	}
	if truth(request["offered"]) {
		fail(http.StatusConflict, "Вы уже отправили предложение")
	}
	when, price := bookingTerms(input["time"], input["price"], time.Now())
	booking := M{"id": id(), "requestId": request["id"], "athleteId": request["athleteId"],
		"athleteName": request["athleteName"], "coachId": user["id"], "time": when, "price": price,
		"version": 1, "agreed": []any{user["id"]}, "status": "pending"}
	next := copyMap(a.db)
	next["bookings"] = append(append([]M{}, rows(a.db["bookings"])...), booking)
	a.save(next)
	a.notifyPush(str(booking["athleteId"]), "Тренер предложил тренировку.", "cabinet")
}

func (a *App) bookingCoachCard(coachID string) M {
	for _, item := range a.catalog() {
		if item["id"] == coachID {
			return item
		}
	}
	return nil
}

func (a *App) createBooking(user, input M) (M, int) {
	coach := a.bookingCoachCard(str(input["coachId"]))
	if coach == nil {
		fail(http.StatusNotFound, "Тренер не найден")
	}
	when, price := bookingTerms(input["time"], coach["price"], time.Now())
	bookings := rows(a.db["bookings"])
	booking := M{"id": id(), "athleteId": user["id"], "athleteName": user["name"],
		"coachId": coach["id"], "time": when, "price": price, "version": 1, "agreed": []any{user["id"]}, "status": "pending"}
	peer := a.userByID(str(coach["id"]))
	if sameProfileAccount(user, peer) {
		fail(http.StatusForbidden, "Нельзя записаться к самому себе")
	}
	if own, other := a.chatBlockState(str(user["id"]), str(peer["id"])); own || other {
		fail(http.StatusForbidden, "В этом диалоге нельзя отправлять предложения")
	}
	canChat := truth(user["lineId"]) && truth(peer["lineId"]) && published(peer)
	next := copyMap(a.db)
	next["bookings"] = append(append([]M{}, bookings...), booking)
	if canChat {
		for _, existing := range bookings {
			if existing["athleteId"] != user["id"] || existing["coachId"] != peer["id"] ||
				existing["time"] != when || existing["status"] != "pending" {
				continue
			}
			booking = existing
			for _, message := range rows(a.chatWith(user, peer)["messages"]) {
				if message["id"] == booking["id"] {
					result := copyMap(booking)
					result["chatPeerId"] = peer["id"]
					return result, http.StatusOK
				}
			}
			next["bookings"] = bookings
			break
		}
		next["conversations"] = a.appendChatMessage(user, peer, M{
			"id": booking["id"], "sender": user["id"], "time": nowMS(), "text": "Предложение о тренировке",
			"training": M{"time": booking["time"], "price": booking["price"]},
		})
	}
	a.save(next)
	result := copyMap(booking)
	if canChat {
		a.signalChat(str(user["id"]), str(peer["id"]))
		a.notifyPush(str(peer["id"]), "Новое предложение о тренировке.", "chat/"+str(user["id"]))
		result["chatPeerId"] = peer["id"]
	}
	return result, http.StatusCreated
}

func (a *App) respondBooking(user, input M) {
	action := str(input["action"])
	if incompleteCoach(user) && action != "cancel" {
		fail(http.StatusForbidden, "Сначала заполните анкету тренера")
	}
	var old M
	index := -1
	records := rows(a.db["bookings"])
	actor := str(user["id"])
	for i, booking := range records {
		if booking["id"] == str(input["id"]) && bookingParticipant(booking, actor) {
			old, index = booking, i
			break
		}
	}
	if old == nil {
		fail(http.StatusNotFound, "Заявка не найдена")
	}
	if !integer(input["version"]) || num(old["version"]) != num(input["version"]) {
		fail(http.StatusConflict, "Условия изменились. Откройте свежую версию заявки.")
	}
	booking := copyMap(old)
	now := time.Now()
	status := bookingStatus(old, now)
	when := bookingTime(old["time"])
	requestID := str(old["requestId"])
	requests := rows(a.db["trainingRequests"])
	matchIndex := -1
	if action == "cancel" && (status == "pending" || status == "confirmed") && when.After(now) {
		booking["status"] = "cancelled"
	} else {
		if status != "pending" {
			fail(http.StatusConflict, "Заявка уже закрыта для согласования")
		}
		switch action {
		case "propose":
			booking["time"], booking["price"] = bookingTerms(input["time"], input["price"], now)
			booking["agreed"] = []any{actor}
			booking["previous"] = M{"time": old["time"], "price": old["price"]}
		case "accept":
			agreed := vals(old["agreed"])
			for _, participant := range agreed {
				if participant == actor {
					fail(http.StatusBadRequest, "Действие недоступно")
				}
			}
			if requestID != "" {
				for i, request := range requests {
					if request["id"] == requestID && request["status"] == "open" {
						matchIndex = i
						break
					}
				}
				if matchIndex < 0 {
					fail(http.StatusConflict, "Заявка уже закрыта")
				}
			}
			for _, item := range records {
				if item["id"] == old["id"] || item["status"] != "confirmed" ||
					(item["coachId"] != old["coachId"] && item["athleteId"] != old["athleteId"]) {
					continue
				}
				other := bookingTime(item["time"])
				if !other.IsZero() && when.Sub(other).Abs() < time.Hour {
					fail(http.StatusConflict, "Это время уже занято. Предложите другое.")
				}
			}
			booking["agreed"] = append(append([]any{}, agreed...), actor)
			booking["status"] = "confirmed"
		case "decline":
			if user["role"] != "coach" {
				fail(http.StatusBadRequest, "Действие недоступно")
			}
			booking["status"] = "declined"
		default:
			fail(http.StatusBadRequest, "Действие недоступно")
		}
	}
	booking["version"] = num(old["version"]) + 1
	next := copyMap(a.db)
	bookings := append([]M{}, records...)
	if matchIndex >= 0 {
		requests = append([]M{}, requests...)
		matched := copyMap(requests[matchIndex])
		matched["status"] = "matched"
		requests[matchIndex] = matched
		next["trainingRequests"] = requests
		bookings = bookingCancelRequestOffers(records, requestID, str(old["id"]), now)
	}
	bookings[index] = booking
	next["bookings"] = bookings
	var reminderRecipients []string
	if str(booking["status"]) == "confirmed" && !truth(booking["remindedAt"]) {
		coach := a.userByID(str(booking["coachId"]))
		place := str(obj(coach["coach"])["place"])
		meeting := "Место встречи уточните в чате."
		if place != "" {
			meeting = "Место встречи: " + place + "."
		}
		when := bookingTime(booking["time"])
		reminder := M{"id": id(), "sender": "system", "notice": true, "text": "Тренировка запланирована: " + when.In(time.FixedZone("MSK", 3*60*60)).Format("02.01.2006 в 15:04") + ". " + meeting, "time": nowMS(), "training": M{"time": booking["time"], "place": place}}
		for i, conversation := range rows(next["conversations"]) {
			if str(conversation["athleteId"]) == str(booking["athleteId"]) && str(conversation["coachId"]) == str(booking["coachId"]) {
				updated := copyMap(conversation)
				updated["messages"] = append(slices.Clone(rows(conversation["messages"])), reminder)
				conversations := slices.Clone(rows(next["conversations"]))
				conversations[i] = updated
				next["conversations"] = conversations
				booking["remindedAt"] = nowMS()
				bookings[index] = booking
				reminderRecipients = []string{str(booking["athleteId"]), str(booking["coachId"])}
				break
			}
		}
	}
	a.save(next)
	recipient := str(old["coachId"])
	if user["role"] == "coach" {
		recipient = str(old["athleteId"])
	}
	a.notifyPush(recipient, "Обновились условия тренировки.", "cabinet")
	for _, participant := range reminderRecipients {
		a.signalChat(participant)
		a.notifyPush(participant, "Скоро тренировка. Подробности в чате.", "chats")
	}
}

func (a *App) handleBookings(c *Request) bool {
	if c.Method != http.MethodPost || c.User == nil {
		return false
	}
	role := str(c.User["role"])
	switch c.Path {
	case "/api/training-requests":
		if role != "athlete" {
			return false
		}
		a.createTrainingRequest(c.User, c.Input)
		c.json(M{}, http.StatusCreated)
	case "/api/training-requests/manage":
		if role != "athlete" {
			return false
		}
		a.manageTrainingRequest(c.User, c.Input)
		c.json(M{}, http.StatusOK)
	case "/api/training-requests/offer":
		if role != "coach" {
			return false
		}
		a.makeTrainingOffer(c.User, c.Input)
		c.json(M{}, http.StatusCreated)
	case "/api/bookings":
		if role != "athlete" {
			return false
		}
		result, status := a.createBooking(c.User, c.Input)
		c.json(result, status)
	case "/api/respond":
		a.respondBooking(c.User, c.Input)
		c.json(M{}, http.StatusOK)
	default:
		return false
	}
	return true
}
