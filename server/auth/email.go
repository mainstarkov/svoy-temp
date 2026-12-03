package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math/big"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
)

type verification struct {
	id, email, intent, accountID string
	profile                      profile
	digest, png                  []byte
	expires, resendUntil         time.Time
	attempts                     int
}
type verificationInput struct {
	ID      string  `json:"challengeId"`
	Email   string  `json:"email"`
	Intent  string  `json:"intent"`
	Profile profile `json:"profile"`
	Code    string  `json:"code"`
}

var emailPattern = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`)
var namePattern = regexp.MustCompile(`^[\pL' -]+$`)
var usernamePattern = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_]{2,31}$`)
var sixDigits = regexp.MustCompile(`^[0-9]{6}$`)
var challengePattern = regexp.MustCompile(`^[a-f0-9]{32}$`)

func cleanEmail(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if len(value) < 5 || len(value) > 254 || !emailPattern.MatchString(value) {
		return ""
	}
	return value
}
func cleanName(value string) string {
	value = strings.Join(strings.Fields(value), " ")
	if n := utf8.RuneCountInString(value); n < 2 || n > 50 || !namePattern.MatchString(value) {
		return ""
	}
	return value
}
func codeNumber() string {
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		panic("system randomness unavailable")
	}
	return fmt.Sprintf("%06d", 100000+n.Int64())
}

func renderCaptcha(code string) ([]byte, error) {
	const width, height = 252, 82
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{238, 244, 251, 255}), image.Point{}, draw.Src)
	noise := make([]byte, 800)
	if _, err := rand.Read(noise); err != nil {
		return nil, err
	}
	for i := 0; i < len(noise)-3; i += 4 {
		x, y := int(noise[i])%width, int(noise[i+1])%height
		c := color.RGBA{155 + noise[i+2]%65, 175 + noise[i+3]%60, 205, 255}
		for j := 0; j < 20; j++ {
			if (x+j)%3 != 0 {
				img.Set(x+j, y+j/3, c)
			}
		}
	}
	parsed, err := opentype.Parse(gobold.TTF)
	if err != nil {
		return nil, err
	}
	for i, symbol := range code {
		face, err := opentype.NewFace(parsed, &opentype.FaceOptions{Size: 34 + float64(noise[i]%9), DPI: 72, Hinting: font.HintingFull})
		if err != nil {
			return nil, err
		}
		drawer := font.Drawer{Dst: img, Src: image.NewUniform(color.RGBA{25 + noise[i+6]%35, 55 + noise[i+12]%40, 110, 255}),
			Face: face, Dot: fixed.P(17+i*37+int(noise[i+18]%8), 53+int(noise[i+24]%18)-8)}
		drawer.DrawString(string(symbol))
		if err = face.Close(); err != nil {
			return nil, err
		}
	}
	for i := 0; i < 8; i++ {
		c := color.RGBA{130, 154, 192, 255}
		for x := 0; x < width; x++ {
			y := (int(noise[32+i]) + x*(i+1)/13) % height
			if x%4 != 0 {
				img.Set(x, y, c)
			}
		}
	}
	var out bytes.Buffer
	if err = png.Encode(&out, img); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func (s *service) allowedRequest(r *http.Request) bool {
	s.sweep()
	return s.allow("request:"+clientKey(r), time.Minute, 0, 100, true)
}

func (s *service) createCaptcha(w http.ResponseWriter, r *http.Request) {
	var input verificationInput
	if !decode(w, r, &input) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.allowedRequest(r) {
		reject(w, 429, "RATE_LIMITED", "Слишком много запросов. Повторите через минуту.")
		return
	}
	input.Email = cleanEmail(input.Email)
	if input.Email == "" {
		reject(w, 400, "INVALID_EMAIL", "Укажите корректный адрес электронной почты.")
		return
	}
	if input.Intent == "login" {
		if s.byEmail(input.Email) == nil {
			reject(w, 404, "ACCOUNT_NOT_FOUND", "Аккаунт с таким email не найден. Проверьте адрес или зарегистрируйтесь.")
			return
		}
	} else {
		input.Intent = "register"
		input.Profile.FirstName = cleanName(input.Profile.FirstName)
		input.Profile.LastName = cleanName(input.Profile.LastName)
		input.Profile.Username = strings.TrimLeft(strings.TrimSpace(input.Profile.Username), "@")
		if input.Profile.FirstName == "" || input.Profile.LastName == "" || !usernamePattern.MatchString(input.Profile.Username) {
			reject(w, 400, "INVALID_PROFILE", "Проверьте имя, фамилию и юзернейм перед продолжением.")
			return
		}
		if s.byEmail(input.Email) != nil {
			reject(w, 409, "EMAIL_ALREADY_EXISTS", "Этот email уже зарегистрирован.")
			return
		}
		if s.usernameTaken(input.Profile.Username) {
			reject(w, 409, "USERNAME_TAKEN", "Юзернейм уже занят. Выберите другой.")
			return
		}
	}
	if len(s.captchas) >= 3000 || !s.allow("captcha:"+input.Email, 15*time.Minute, 0, 25, true) {
		reject(w, 429, "SEND_LIMIT_EXCEEDED", "Слишком много обновлений капчи. Попробуйте позже.")
		return
	}
	id, code := randomHex(16), codeNumber()
	data, err := renderCaptcha(code)
	if err != nil {
		reject(w, 500, "", "Не удалось создать картинку.")
		return
	}
	for old, item := range s.captchas {
		if item.email == input.Email {
			delete(s.captchas, old)
		}
	}
	expires := time.Now().Add(5 * time.Minute)
	s.captchas[id] = &verification{id: id, email: input.Email, intent: input.Intent, profile: input.Profile, digest: s.hash("email-captcha:" + id + ":" + code), png: data, expires: expires}
	respond(w, 201, map[string]any{"challengeId": id, "email": input.Email, "expiresAt": expires.UnixMilli(), "ttlSeconds": 300,
		"maxAttempts": 5, "attemptsRemaining": 5, "imageUrl": "/api/auth/captcha/" + id + "/image"})
}
func (s *service) captchaImage(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !challengePattern.MatchString(id) {
		w.WriteHeader(400)
		return
	}
	s.mu.Lock()
	item := s.captchas[id]
	s.mu.Unlock()
	if item == nil || !time.Now().Before(item.expires) {
		w.WriteHeader(404)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	_, _ = w.Write(item.png)
}

func (s *service) verifyCaptcha(w http.ResponseWriter, r *http.Request) {
	var input verificationInput
	if !decode(w, r, &input) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.allowedRequest(r) {
		reject(w, 429, "RATE_LIMITED", "Повторите через минуту.")
		return
	}
	if !challengePattern.MatchString(input.ID) {
		reject(w, 400, "INVALID_CHALLENGE", "Проверка не найдена. Обновите картинку.")
		return
	}
	if cleanEmail(input.Email) == "" {
		reject(w, 400, "INVALID_EMAIL", "Некорректный адрес электронной почты.")
		return
	}
	input.Code = strings.TrimSpace(input.Code)
	item := s.captchas[input.ID]
	if item == nil {
		reject(w, 410, "CHALLENGE_CONSUMED_OR_MISSING", "Код устарел. Обновите картинку.")
		return
	}
	if cleanEmail(input.Email) != item.email {
		reject(w, 400, "EMAIL_MISMATCH", "Адрес почты изменился. Обновите проверку.")
		return
	}
	if !sixDigits.MatchString(input.Code) {
		reject(w, 400, "INVALID_CODE_FORMAT", "Введите ровно 6 цифр с картинки.")
		return
	}
	if !hmac.Equal(item.digest, s.hash("email-captcha:"+item.id+":"+input.Code)) {
		item.attempts++
		if item.attempts >= 5 {
			delete(s.captchas, item.id)
			respond(w, 429, map[string]any{"verified": false, "code": "ATTEMPTS_EXHAUSTED", "attemptsRemaining": 0, "error": "Попытки исчерпаны. Обновите картинку."})
			return
		}
		respond(w, 422, map[string]any{"verified": false, "code": "WRONG_CODE", "attemptsRemaining": 5 - item.attempts, "error": "Код не совпал"})
		return
	}
	s.sendCode(w, r, item, nil, func() { delete(s.captchas, item.id) })
}

func (s *service) linkEmail(w http.ResponseWriter, r *http.Request) {
	var input verificationInput
	if !decode(w, r, &input) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	active := s.active(r)
	if active == nil {
		reject(w, 401, "", "Войдите в свой профиль заново.")
		return
	}
	if !s.allowedRequest(r) {
		reject(w, 429, "RATE_LIMITED", "Слишком много запросов.")
		return
	}
	email := cleanEmail(input.Email)
	if email == "" {
		reject(w, 400, "", "Укажите корректный email.")
		return
	}
	if s.emailUnavailable(active, email) {
		reject(w, 409, "", "Адрес уже используется или достигнут лимит привязок.")
		return
	}
	s.sendCode(w, r, &verification{email: email, intent: "link", accountID: active.ID}, nil, nil)
}

func (s *service) emailUnavailable(active *account, email string) bool {
	owner := s.byEmail(email)
	if len(active.Emails) >= 5 || (owner != nil && owner.ID != active.ID) {
		return true
	}
	for _, stored := range active.Emails {
		if stored == email {
			return true
		}
	}
	return false
}

func (s *service) resendEmail(w http.ResponseWriter, r *http.Request) {
	var input verificationInput
	if !decode(w, r, &input) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.allowedRequest(r) {
		reject(w, 429, "RATE_LIMITED", "Повторите через минуту.")
		return
	}
	item := s.codes[input.ID]
	if item == nil || !time.Now().Before(item.resendUntil) {
		reject(w, 410, "RESEND_EXPIRED", "Сеанс проверки истёк. Начните вход заново.")
		return
	}
	if item.accountID != "" {
		if active := s.active(r); active == nil || active.ID != item.accountID {
			reject(w, 401, "", "Войдите в свой профиль заново.")
			return
		}
	}
	s.sendCode(w, r, item, item, nil)
}

// sendCode releases the service lock during delivery and reacquires it before returning.
func (s *service) sendCode(w http.ResponseWriter, r *http.Request, item, previous *verification, after func()) {
	if s.sending[item.email] {
		reject(w, 429, "MAIL_BUSY", "Письмо уже отправляется. Подождите.")
		return
	}
	if len(s.codes) >= 3000 {
		reject(w, 429, "MAIL_LIMIT", "Слишком много запросов.")
		return
	}
	rules := []struct {
		key      string
		cooldown time.Duration
		limit    int
	}{
		{"mail-email:" + item.email, time.Minute, 3}, {"mail-ip:" + clientKey(r), 0, 12}, {"mail-all", 0, 60},
	}
	for _, rule := range rules {
		if !s.allow(rule.key, 15*time.Minute, rule.cooldown, rule.limit, false) {
			reject(w, 429, "MAIL_LIMIT", "Попробуйте отправить письмо позже.")
			return
		}
	}
	for _, rule := range rules {
		s.allow(rule.key, 15*time.Minute, rule.cooldown, rule.limit, true)
	}
	id := randomHex(16)
	if previous != nil {
		id = previous.id
	}
	otp := codeNumber()
	digest := s.hash("email-otp:" + id + ":" + otp)
	for previous != nil && hmac.Equal(digest, previous.digest) {
		otp = codeNumber()
		digest = s.hash("email-otp:" + id + ":" + otp)
	}
	s.sending[item.email] = true
	var err error
	func() {
		s.mu.Unlock()
		defer s.mu.Lock()
		err = s.deliver(item.email, otp, r.Header.Get("X-Aspart-House"))
	}()
	delete(s.sending, item.email)
	if errors.Is(err, errMailUnconfigured) {
		reject(w, 503, "MAIL_UNCONFIGURED", "Отправка писем пока не настроена на сервере.")
		return
	}
	if err != nil {
		reject(w, 502, "MAIL_DELIVERY_FAILED", "Не удалось отправить письмо. Попробуйте позже.")
		return
	}
	for old, existing := range s.codes {
		if existing.email == item.email {
			delete(s.codes, old)
		}
	}
	if after != nil {
		after()
	}
	now := time.Now()
	deadline := now.Add(30 * time.Minute)
	if previous != nil {
		deadline = previous.resendUntil
	}
	expires := now.Add(5 * time.Minute)
	s.codes[id] = &verification{id: id, email: item.email, intent: item.intent, profile: item.profile, accountID: item.accountID, digest: digest, expires: expires, resendUntil: deadline}
	respond(w, 201, map[string]any{"mailChallenge": map[string]any{"challengeId": id, "email": item.email, "expiresAt": expires.UnixMilli(),
		"maxAttempts": 5, "attemptsRemaining": 5, "resendAt": now.Add(time.Minute).UnixMilli()}})
}

func (s *service) verifyEmail(w http.ResponseWriter, r *http.Request) {
	var input verificationInput
	if !decode(w, r, &input) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.allowedRequest(r) {
		reject(w, 429, "RATE_LIMITED", "Слишком много попыток. Повторите через минуту.")
		return
	}
	item := s.codes[input.ID]
	if item == nil || !time.Now().Before(item.expires) {
		reject(w, 410, "EXPIRED", "Код истёк или уже использован. Запросите новое письмо.")
		return
	}
	active := s.active(r)
	if item.accountID != "" && (active == nil || active.ID != item.accountID) {
		reject(w, 401, "", "Войдите в свой профиль заново.")
		return
	}
	if s.sending[item.email] {
		reject(w, 409, "MAIL_BUSY", "Дождитесь отправки нового письма.")
		return
	}
	if item.attempts >= 5 {
		reject(w, 429, "ATTEMPTS_EXHAUSTED", "Попытки закончились. Запросите новое письмо.")
		return
	}
	if !sixDigits.MatchString(input.Code) {
		reject(w, 400, "INVALID_CODE_FORMAT", "Введите шесть цифр из письма.")
		return
	}
	if !hmac.Equal(item.digest, s.hash("email-otp:"+item.id+":"+input.Code)) {
		item.attempts++
		respond(w, 422, map[string]any{"verified": false, "code": "WRONG_CODE", "attemptsRemaining": 5 - item.attempts, "error": "Код из письма не совпал."})
		return
	}
	var result account
	status := 200
	switch item.intent {
	case "link":
		if s.emailUnavailable(active, item.email) {
			reject(w, 409, "", "Адрес уже используется или достигнут лимит привязок.")
			return
		}
		result = *active
		if result.Email == "" {
			result.Email = item.email
		}
		result.EmailVerified = true
		result.Emails = append(append([]string{}, result.Emails...), item.email)
	case "login":
		account := s.byEmail(item.email)
		if account == nil {
			reject(w, 404, "ACCOUNT_NOT_FOUND", "Аккаунт не найден.")
			return
		}
		result = *account
	case "register":
		if s.byEmail(item.email) != nil || s.usernameTaken(item.profile.Username) {
			reject(w, 409, "", "Этот email или юзернейм уже используется.")
			return
		}
		if len(s.accounts) >= 10000 {
			reject(w, 503, "", "Регистрация временно недоступна.")
			return
		}
		result = account{ID: randomHex(12), profile: item.profile, Email: item.email, EmailVerified: true, Emails: []string{item.email}, Identities: []identity{}, CreatedAt: time.Now().UTC().Format(time.RFC3339Nano)}
		status = 201
	default:
		reject(w, 400, "", "Некорректный запрос.")
		return
	}
	if item.intent != "login" && s.saveAccount(result) != nil {
		reject(w, 500, "", "Не удалось сохранить изменения.")
		return
	}
	delete(s.codes, item.id)
	if item.intent != "link" {
		s.signIn(w, r, result.ID)
	}
	respond(w, status, map[string]any{"verified": true, "account": publicAccount(&result)})
}
