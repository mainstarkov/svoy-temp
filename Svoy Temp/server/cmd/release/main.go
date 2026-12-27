package main

import (
	"context"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
	"log"
	"net/http"
	"os"
	"sync"
	"time"
)

type M map[string]any

func env(k, v string) string {
	if x := os.Getenv(k); x != "" {
		return x
	}
	return v
}

var androidPushInit sync.Once
var androidPushClient *http.Client
var androidPushURL string

func androidClient() *http.Client {
	androidPushInit.Do(func() {
		file := os.Getenv("SVTP_FIREBASE_CREDENTIALS")
		if file == "" {
			return
		}
		data, err := os.ReadFile(file)
		if err != nil {
			log.Print("cannot read Android push credentials")
			return
		}
		client := &http.Client{Timeout: 8 * time.Second}
		ctx := context.WithValue(context.Background(), oauth2.HTTPClient, client)
		creds, err := google.CredentialsFromJSON(ctx, data, "https://www.googleapis.com/auth/firebase.messaging")
		if err != nil || creds.ProjectID == "" {
			log.Print("invalid Android push credentials")
			return
		}
		androidPushClient = oauth2.NewClient(ctx, creds.TokenSource)
		androidPushClient.Timeout = 8 * time.Second
		androidPushURL = "https://fcm.googleapis.com/v1/projects/" + creds.ProjectID + "/messages:send"
	})
	return androidPushClient
}

// Сервис уведомлений следит за опубликованными версиями двух приложений Android.
func main() {
	if androidClient() == nil {
		log.Fatal("No client")
	}
	watchAndroidReleases("/var/lib/svoy-release/release")
	select {}
}
