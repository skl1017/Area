// Producer: publishes workflow.run jobs with publisher confirms.
//
//	producer -node ok|slow|flaky|fail [-n 1]
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"time"

	"github.com/area/spikes/rabbitmq/common"
	amqp "github.com/rabbitmq/amqp091-go"
)

func main() {
	node := flag.String("node", "ok", "fake node to run: ok, slow, flaky, fail")
	n := flag.Int("n", 1, "number of jobs to publish")
	flag.Parse()

	conn, err := amqp.Dial(common.URL())
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close()

	ch, err := conn.Channel()
	if err != nil {
		log.Fatal(err)
	}
	if err := common.DeclareTopology(ch); err != nil {
		log.Fatal(err)
	}
	if err := ch.Confirm(false); err != nil {
		log.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	for i := 0; i < *n; i++ {
		job := common.Job{ID: fmt.Sprintf("%s-%d-%d", *node, time.Now().Unix(), i), Node: *node}
		body, _ := json.Marshal(job)
		if err := common.Publish(ctx, ch, common.RunQueue, body, amqp.Table{common.AttemptHeader: int32(0)}); err != nil {
			log.Fatal(err)
		}
		log.Printf("published job=%s node=%s (confirmed)", job.ID, job.Node)
	}
}
