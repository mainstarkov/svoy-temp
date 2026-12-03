package main

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"

	"golang.org/x/crypto/scrypt"
)

func randomHex() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func passwordMatches(password string, stored any) bool {
	items := vals(stored)
	if len(items) != 2 {
		return false
	}
	digest, err := hex.DecodeString(str(items[1]))
	if err != nil || len(digest) != 32 {
		return false
	}
	calculated, err := scrypt.Key([]byte(password), []byte(str(items[0])), 16384, 8, 1, 32)
	return err == nil && subtle.ConstantTimeCompare(digest, calculated) == 1
}
func incompleteCoach(user M) bool {
	if str(user["role"]) != "coach" || !truth(user["lineId"]) {
		return false
	}
	coach := obj(user["coach"])
	for _, key := range []string{"firstName", "lastName", "sport", "specialty", "skills", "workHistory"} {
		if !truth(coach[key]) {
			return true
		}
	}
	return !truth(user["photo"]) || !integer(coach["years"])
}
func reviewOf(user M) M {
	if review := obj(user["review"]); review != nil {
		return review
	}
	status := "draft"
	if truth(user["coach"]) {
		status = "pending"
	}
	return M{"status": status, "version": 0}
}
func published(user M) bool {
	return !truth(user["banned"]) && obj(user["coach"]) != nil && (truth(user["isDemo"]) || str(reviewOf(user)["status"]) == "approved")
}

const maxCoachCertificatePhotos = 3

func coachCertificatePhotos(user M) []any {
	if stored, exists := user["certificatePhotos"]; exists {
		return vals(stored)
	}
	if photo := str(user["certificate"]); photo != "" {
		return []any{photo}
	}
	return nil
}

func validateTrainingPoint(value any) []float64 {
	if value == nil {
		return nil
	}
	coords, ok := value.([]any)
	if !ok || len(coords) != 2 {
		fail(400, "Укажите широту и долготу")
	}
	lat, latOK := coords[0].(float64)
	lon, lonOK := coords[1].(float64)
	if !latOK || !lonOK || !(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
		fail(400, "Координаты вне допустимого диапазона")
	}
	return []float64{lat, lon}
}

func coachCard(user M) M {
	coach := copyMap(obj(user["coach"]))
	coach["hasPhoto"] = truth(user["photo"])
	coach["certificatePhotoCount"] = len(coachCertificatePhotos(user))
	coach["hasCertificate"] = len(coachCertificatePhotos(user)) > 0
	if truth(coach["trainingPoint"]) {
		coach["point"] = coach["trainingPoint"]
	}
	coach["lastSeen"] = user["lastSeen"]
	return coach
}
func (a *App) catalog() []M {
	coaches := []M{}
	for _, user := range rows(a.db["users"]) {
		if published(user) {
			card := coachCard(user)
			if truth(user["isDemo"]) {
				card["samplePhoto"] = "/coach-" + str(user["id"]) + ".jpg"
			}
			coaches = append(coaches, card)
		}
	}
	return coaches
}
func (a *App) landingStats() M {
	if a.store != nil {
		return a.store.landingStats()
	}
	coaches, athletes := 0, 0
	for _, profile := range rows(a.db["users"]) {
		switch str(profile["role"]) {
		case "coach":
			if published(profile) {
				coaches++
			}
		case "athlete":
			athletes++
		}
	}
	return M{"coaches": coaches, "athletes": athletes}
}
func (a *App) sportTypes() []string {
	if a.store != nil {
		return a.store.sportNames()
	}
	items, seen := []string{}, map[string]bool{}
	for _, profile := range rows(a.db["users"]) {
		if sport := strings.TrimSpace(str(obj(profile["coach"])["sport"])); sport != "" && !seen[sport] {
			seen[sport] = true
			items = append(items, sport)
		}
	}
	return items
}
func (a *App) siblingProfile(user M) M {
	if !truth(user["lineId"]) {
		return nil
	}
	for _, sibling := range rows(a.db["users"]) {
		if str(sibling["lineId"]) == str(user["lineId"]) && str(sibling["role"]) != str(user["role"]) {
			return sibling
		}
	}
	return nil
}
func nameFields(user M) M {
	if coach := obj(user["coach"]); coach != nil {
		return coach
	}
	return user
}
func first(values ...any) any {
	for _, value := range values {
		if truth(value) {
			return value
		}
	}
	return nil
}
func (a *App) publicUser(user M) M {
	if user == nil {
		return nil
	}
	own, sibling := nameFields(user), a.siblingProfile(user)
	shared := nameFields(sibling)
	result := M{"id": user["id"], "profileNumber": user["profileNumber"], "name": user["name"], "role": user["role"], "needsCoachProfile": incompleteCoach(user),
		"needsAthleteProfile": truth(user["needsAthleteProfile"]), "hasCoachPhoto": str(user["role"]) == "coach" && truth(user["photo"]),
		"hasAthletePhoto": str(user["role"]) == "athlete" && truth(user["photo"])}
	for _, key := range []string{"firstName", "lastName"} {
		if value := first(own[key], shared[key]); value != nil {
			result[key] = value
		}
	}
	if value := own["patronymic"]; value != nil {
		result["patronymic"] = value
	} else if value = shared["patronymic"]; value != nil {
		result["patronymic"] = value
	}
	for _, key := range []string{"goal", "preferredMetro"} {
		if value, ok := user[key]; ok {
			result[key] = value
		}
	}
	return result
}
func imageMime(b []byte) string {
	switch {
	case len(b) >= 21 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP" && int(binary.LittleEndian.Uint32(b[4:8])) == len(b)-8:
		chunk := string(b[12:16])
		if chunk == "VP8 " || chunk == "VP8L" || chunk == "VP8X" {
			return "image/webp"
		}
	case len(b) >= 5 && bytes.Equal(b[:3], []byte{255, 216, 255}) && bytes.Equal(b[len(b)-2:], []byte{255, 217}):
		return "image/jpeg"
	}
	return ""
}
func validImage(value any, message string) string {
	encoded := str(value)
	if len(encoded) > 390000 {
		fail(400, message)
	}
	b, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || imageMime(b) == "" {
		fail(400, message)
	}
	return encoded
}
func (a *App) replaceUser(updated M) {
	users := append([]M{}, rows(a.db["users"])...)
	for i, current := range users {
		if str(current["id"]) == str(updated["id"]) {
			users[i] = updated
			break
		}
	}
	next := copyMap(a.db)
	next["users"] = users
	a.save(next)
}
func utfLen(value string) int { return len(utf16.Encode([]rune(value))) }
func trim(value any) string   { return strings.TrimSpace(str(value)) }

var russianName = regexp.MustCompile(`^[А-Яа-яЁё]+(?:[ -][А-Яа-яЁё]+)*$`)

func dash(value string) bool { return value == "-" || value == "–" || value == "—" }
func (a *App) updateAthlete(c *Request) {
	firstName, lastName, patronymic := trim(c.Input["firstName"]), trim(c.Input["lastName"]), trim(c.Input["patronymic"])
	if dash(patronymic) {
		patronymic = ""
	}
	if firstName == "" || lastName == "" || utfLen(firstName) > 60 || utfLen(lastName) > 60 || utfLen(patronymic) > 60 {
		fail(400, "Проверьте имя и фамилию")
	}
	updated := copyMap(c.User)
	goal, ok := c.Input["goal"].(string)
	if !ok {
		goal = str(updated["goal"])
	} else {
		goal = strings.TrimSpace(goal)
	}
	metro, ok := c.Input["preferredMetro"].(string)
	if !ok {
		metro = str(updated["preferredMetro"])
	}
	if utfLen(goal) > 240 || metro != "" && !a.metro(metro) {
		fail(400, "Проверьте цель и станцию метро")
	}
	updated["firstName"], updated["lastName"], updated["patronymic"] = firstName, lastName, patronymic
	updated["name"], updated["goal"], updated["preferredMetro"] = fullName(firstName, patronymic, lastName), goal, metro
	updated["needsAthleteProfile"] = false
	a.replaceUser(updated)
	c.json(M{}, 200)
}
func fullName(parts ...string) string {
	present := make([]string, 0, len(parts))
	for _, part := range parts {
		if part != "" {
			present = append(present, part)
		}
	}
	return strings.Join(present, " ")
}
func (a *App) updateCoach(c *Request) {
	in, user := c.Input, c.User
	previous := obj(user["coach"])
	field := func(key string) string {
		if value, ok := in[key].(string); ok {
			return strings.TrimSpace(value)
		}
		return str(previous[key])
	}
	specialty, skills, experience := field("specialty"), field("skills"), field("experience")
	if specialty == "" || utfLen(specialty) > 80 || skills == "" || utfLen(skills) > 600 || utfLen(experience) > 600 {
		fail(400, "Укажите специализацию и навыки, опыт — до 600 символов")
	}
	sport, place, price, travel := trim(in["sport"]), str(in["place"]), num(in["price"]), num(in["travel"])
	point := a.locations[place]
	stationLine := trim(in["stationLine"])
	if stationLine != "" {
		point = nil
		for _, station := range a.metroData {
			if len(station) > 3 && str(station[0]) == place && str(station[3]) == stationLine {
				point = []float64{num(station[1]), num(station[2])}
				break
			}
		}
	}
	if sport == "" || utfLen(str(in["sport"])) > 40 || point == nil || !integer(in["price"]) || price < 0 || price > 100000 || !integer(in["travel"]) || travel < 0 || travel > 25 {
		fail(400, "Проверьте вид спорта, метро, цену и радиус")
	}
	firstName, lastName, patronymic := trim(in["firstName"]), trim(in["lastName"]), trim(in["patronymic"])
	if !russianName.MatchString(firstName) || !russianName.MatchString(lastName) || utfLen(firstName) > 60 || utfLen(lastName) > 60 {
		fail(400, "Проверьте имя и фамилию: используйте русские буквы")
	}
	if patronymic == "" || (!dash(patronymic) && !russianName.MatchString(patronymic)) || utfLen(patronymic) > 60 {
		fail(400, "Укажите отчество или поставьте прочерк")
	}
	if dash(patronymic) {
		patronymic = ""
	}
	work, certificates, years := trim(in["workHistory"]), trim(in["certificates"]), num(in["years"])
	if work == "" || utfLen(work) > 600 || utfLen(certificates) > 400 || !integer(in["years"]) || years < 0 || years > 80 {
		fail(400, "Проверьте стаж и места работы или обучения")
	}
	photo := in["photo"]
	if photo == nil {
		photo = user["photo"]
	}
	updated := copyMap(user)
	updated["photo"] = validImage(photo, "Добавьте корректную фотографию лица")
	if supplied, exists := in["certificatePhotos"]; exists {
		photos, ok := supplied.([]any)
		if !ok || len(photos) > maxCoachCertificatePhotos {
			fail(400, "Можно загрузить до трёх фотографий грамот")
		}
		validated := make([]string, len(photos))
		for i, photo := range photos {
			validated[i] = validImage(photo, "Добавьте корректные фотографии грамот")
		}
		updated["certificatePhotos"] = validated
		delete(updated, "certificate")
	} else if truth(in["certificate"]) {
		updated["certificate"] = validImage(in["certificate"], "Добавьте корректное фото грамоты")
		delete(updated, "certificatePhotos")
	}
	name := fullName(firstName, patronymic, lastName)
	coach := M{"id": user["id"], "name": name, "firstName": firstName, "lastName": lastName, "sport": sport, "place": place, "stationLine": stationLine, "point": point,
		"price": price, "travel": travel, "experience": experience, "specialty": specialty, "skills": skills, "years": years, "workHistory": work, "certificates": certificates}
	if location, supplied := in["trainingPoint"]; supplied {
		if location != nil {
			coach["trainingPoint"] = validateTrainingPoint(location)
		}
	} else if saved := previous["trainingPoint"]; saved != nil {
		coach["trainingPoint"] = saved
	}
	if patronymic != "" {
		coach["patronymic"] = patronymic
	}
	updated["name"], updated["coach"], updated["review"] = name, coach, M{"status": "pending", "version": num(reviewOf(user)["version"]) + 1}
	a.replaceUser(updated)
	c.json(M{}, 200)
}

var moscow = time.FixedZone("MSK", 3*60*60)

func statsDate(t time.Time) string { return t.In(moscow).Format("2006-01-02") }
func (a *App) coachStats(user M) M {
	now := time.Now()
	views := obj(obj(a.db["profileViews"])[str(user["id"])])
	viewers := map[string]bool{}
	days := make([]M, 7)
	past, upcoming := 0, 0
	trainings := map[string]int{}
	for _, booking := range a.listBookings(user) {
		if str(booking["status"]) != "confirmed" {
			continue
		}
		t, err := time.Parse(time.RFC3339, str(booking["time"]))
		if err != nil {
			continue
		}
		if t.After(now) {
			upcoming++
		} else {
			past++
			trainings[statsDate(t)]++
		}
	}
	for i := range days {
		day := statsDate(now.AddDate(0, 0, i-6))
		items := vals(views[day])
		for _, viewer := range items {
			viewers[str(viewer)] = true
		}
		days[i] = M{"day": day, "views": len(items), "trainings": trainings[day]}
	}
	return M{"viewers": len(viewers), "past": past, "upcoming": upcoming, "days": days}
}

var visitorPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)

func (c *Request) visitor() string {
	browser := c.cookie("svoy_visitor")
	if !visitorPattern.MatchString(browser) {
		browser = randomHex()
		c.setCookie("svoy_visitor", browser, "/", 2592000, false)
	}
	return "guest:" + browser
}
func (a *App) profileView(c *Request) {
	if c.Header.Get("Origin") != c.Origin {
		fail(403, "Запрос с другого сайта")
	}
	coach := a.userByID(str(c.Input["id"]))
	if c.Coach || !published(coach) || str(coach["lineId"]) == str(c.Access["lineId"]) {
		c.json(M{}, 200)
		return
	}
	browser := c.visitor()
	viewer := browser
	if truth(c.User["lineId"]) {
		viewer = str(c.User["id"])
	}
	profiles := copyMap(obj(a.db["profileViews"]))
	coachID := str(coach["id"])
	all := obj(profiles[coachID])
	recent := M{}
	now := time.Now()
	cutoff, today := statsDate(now.AddDate(0, 0, -6)), statsDate(now)
	changed := false
	for day, list := range all {
		if day < cutoff {
			continue
		}
		if viewer == browser {
			recent[day] = list
			continue
		}
		seen := map[string]bool{}
		deduped := make([]string, 0, len(vals(list)))
		for _, item := range vals(list) {
			value := str(item)
			if value == browser {
				changed = true
				value = viewer
			}
			if !seen[value] {
				seen[value] = true
				deduped = append(deduped, value)
			}
		}
		recent[day] = deduped
	}
	found := false
	for _, item := range vals(recent[today]) {
		if str(item) == viewer {
			found = true
			break
		}
	}
	if !found {
		if len(vals(recent[today])) >= 10000 {
			fail(429, "Достигнут дневной лимит учёта просмотров")
		}
		recent[today] = append(append([]any{}, vals(recent[today])...), viewer)
		changed = true
	}
	if changed {
		profiles[coachID] = recent
		next := copyMap(a.db)
		next["profileViews"] = profiles
		a.save(next)
	}
	c.json(M{}, 200)
}
