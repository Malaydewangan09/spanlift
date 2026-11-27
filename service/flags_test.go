package main

import (
	"context"
	"errors"
	"testing"

	flagsmith "github.com/Flagsmith/flagsmith-go-client/v5"
	"github.com/open-feature/go-sdk/openfeature"
)

func evaluate(t *testing.T, flag flagsmith.Flag, err error) openfeature.StringResolutionDetail {
	t.Helper()
	p := experimentProvider{lookup: func(context.Context, string, string) (flagsmith.Flag, error) { return flag, err }}
	return p.StringEvaluation(context.Background(), flagKey, controlValue, openfeature.FlattenedContext{openfeature.TargetingKey: "user-0042"})
}

func TestEnrolledIdentityCarriesVariantAndExperimentID(t *testing.T) {
	for _, variant := range []string{cacheValue, controlValue} {
		got := evaluate(t, flagsmith.Flag{Enabled: true, Value: variant, Variant: variant,
			Experiment: &flagsmith.ExperimentMetadata{ID: 7, InExperiment: true}}, nil)

		if got.Value != variant || got.Variant != variant {
			t.Fatalf("value %q variant %q, want %q", got.Value, got.Variant, variant)
		}
		if attrs := experimentID(got.FlagMetadata); len(attrs) != 1 || attrs[0].Value.AsInt64() != 7 {
			t.Fatalf("experiment.id attributes = %v, want experiment.id=7", attrs)
		}
	}
}

// After a pause and a 0% rollout, users get control without being enrolled. Tagging them would send a
// second exposure for cache users, and Flagsmith would quarantine them out of the results.
func TestIdentityOutsideExperimentHasNoExperimentID(t *testing.T) {
	got := evaluate(t, flagsmith.Flag{Enabled: true, Value: controlValue, Variant: controlValue,
		Experiment: &flagsmith.ExperimentMetadata{ID: 7, InExperiment: false}}, nil)

	if got.Value != controlValue {
		t.Fatalf("value = %q, want %q", got.Value, controlValue)
	}
	if attrs := experimentID(got.FlagMetadata); len(attrs) != 0 {
		t.Fatalf("experiment.id attributes = %v, want none", attrs)
	}
}

func TestLookupFailureServesControlWithAnError(t *testing.T) {
	got := evaluate(t, flagsmith.Flag{}, errors.New("environment not loaded"))

	if got.Value != controlValue || got.ResolutionError.Error() == "" {
		t.Fatalf("value %q error %v, want control with an error", got.Value, got.ResolutionError)
	}
}

func TestProviderIsReadyThroughTheSDK(t *testing.T) {
	p := &experimentProvider{lookup: func(context.Context, string, string) (flagsmith.Flag, error) {
		return flagsmith.Flag{Enabled: true, Value: cacheValue, Variant: cacheValue}, nil
	}}
	if err := openfeature.SetProviderAndWait(p); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(openfeature.Shutdown)

	got, err := openfeature.NewClient("test").StringValueDetails(context.Background(), flagKey, controlValue, openfeature.NewEvaluationContext("user-0042", nil))
	if err != nil || got.Value != cacheValue {
		t.Fatalf("value %q error %v, want %q and no error", got.Value, err, cacheValue)
	}
}
