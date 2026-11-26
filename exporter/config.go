package flagsmithexporter

import (
	"errors"
	"time"

	"go.opentelemetry.io/collector/config/confighttp"
	"go.opentelemetry.io/collector/config/configopaque"
	"go.opentelemetry.io/collector/config/configoptional"
	"go.opentelemetry.io/collector/config/configretry"
	"go.opentelemetry.io/collector/exporter/exporterhelper"
)

type Config struct {
	ClientConfig   confighttp.ClientConfig                                  `mapstructure:",squash"`
	QueueConfig    configoptional.Optional[exporterhelper.QueueBatchConfig] `mapstructure:"sending_queue"`
	RetryConfig    configretry.BackOffConfig                                `mapstructure:"retry_on_failure"`
	EnvironmentKey configopaque.String                                      `mapstructure:"environment_key"`
	// Feature limits the join to evaluations of one flag. Empty means any flag evaluation on the span.
	Feature       string        `mapstructure:"feature"`
	SlowThreshold time.Duration `mapstructure:"slow_threshold"`
}

func (c *Config) Validate() error {
	if c.ClientConfig.Endpoint == "" {
		return errors.New("endpoint must be set to the Flagsmith API base URL, for example http://flagsmith:8000")
	}
	if c.EnvironmentKey == "" {
		return errors.New("environment_key must be set to the Flagsmith server-side environment key")
	}
	if c.SlowThreshold <= 0 {
		return errors.New("slow_threshold must be a positive duration, for example 300ms")
	}
	return nil
}
