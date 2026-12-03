package main

import (
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"time"
)

var errMailUnconfigured = errors.New("mail is not configured")

func sendMail(recipient, code, surface string) error {
	host := env("SMTP_HOST", "")
	user := env("SMTP_USER", "")
	password := env("SMTP_PASS", env("SMTP_PASSWORD", ""))
	from, err := mail.ParseAddress(env("MAIL_FROM", user))
	if host == "" || user == "" || password == "" || err != nil {
		return errMailUnconfigured
	}
	port := env("SMTP_PORT", "587")
	portNumber, err := strconv.Atoi(port)
	if err != nil || portNumber < 1 || portNumber > 65535 {
		return errMailUnconfigured
	}
	secure := strings.EqualFold(env("SMTP_SECURE", strconv.FormatBool(port == "465")), "true")
	address := net.JoinHostPort(host, port)
	config := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	if secure {
		conn, err = tls.DialWithDialer(dialer, "tcp", address, config)
	} else {
		conn, err = dialer.Dial("tcp", address)
	}
	if err != nil {
		return err
	}
	defer conn.Close()
	if err = conn.SetDeadline(time.Now().Add(15 * time.Second)); err != nil {
		return err
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer client.Close()
	if !secure {
		if available, _ := client.Extension("STARTTLS"); !available {
			return errors.New("SMTP server does not offer STARTTLS")
		}
		if err = client.StartTLS(config); err != nil {
			return err
		}
	}
	if err = client.Auth(smtp.PlainAuth("", user, password, host)); err != nil {
		return err
	}
	if err = client.Mail(from.Address); err != nil {
		return err
	}
	if err = client.Rcpt(recipient); err != nil {
		return err
	}
	delivery, err := client.Data()
	if err != nil {
		return err
	}
	brand := "Линия"
	if surface == "coach" || surface == "1" || surface == "coach-new" || surface == "athlete-new" {
		brand = "Свой темп"
	}
	template := "From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nКод подтверждения: %s\r\n\r\nКод действует 5 минут. Если вы его не запрашивали, проигнорируйте это письмо.\r\n"
	_, err = fmt.Fprintf(delivery, template, from.String(), recipient, mime.QEncoding.Encode("UTF-8", brand+" · код подтверждения"), code)
	if closeErr := delivery.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	_ = client.Quit()
	return nil
}
