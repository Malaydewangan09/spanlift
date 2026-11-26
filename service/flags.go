package main

import (
	"context"
	"fmt"

	flagsmith "github.com/Flagsmith/flagsmith-go-client/v5"
	"github.com/open-feature/go-sdk/openfeature"
)

// identityFlag returns one flag as evaluated for an identity.
type identityFlag func(ctx context.Context, identity, feature string) (flagsmith.Flag, error)

func flagsmithLookup(c *flagsmith.Client) identityFlag {
	return func(ctx context.Context, identity, feature string) (flagsmith.Flag, error) {
		flags, err := c.GetIdentityFlags(ctx, identity, nil)
		if err != nil {
			return flagsmith.Flag{}, err
		}
		return flags.GetFlag(feature)
	}
}

// experimentProvider is an OpenFeature provider for string flags that keeps what the stock Flagsmith
// provider drops: the variant key, and experiment.id when the identity is enrolled in a running experiment.
// The exporter sends exposures only for enrolled identities, so after a pause nobody lands in two variants.
type experimentProvider struct {
	lookup identityFlag
}

func (p experimentProvider) Metadata() openfeature.Metadata {
	return openfeature.Metadata{Name: "spanlift-flagsmith"}
}

func (p experimentProvider) Hooks() []openfeature.Hook { return nil }

func (p experimentProvider) StringEvaluation(ctx context.Context, feature, defaultValue string, flatCtx openfeature.FlattenedContext) openfeature.StringResolutionDetail {
	identity, _ := flatCtx[openfeature.TargetingKey].(string)
	if identity == "" {
		return stringError(defaultValue, openfeature.NewTargetingKeyMissingResolutionError("an identity is required to evaluate experiment flags"))
	}
	flag, err := p.lookup(ctx, identity, feature)
	if err != nil {
		return stringError(defaultValue, openfeature.NewGeneralResolutionError(err.Error()))
	}
	if !flag.Enabled {
		return openfeature.StringResolutionDetail{Value: defaultValue, ProviderResolutionDetail: openfeature.ProviderResolutionDetail{Reason: openfeature.DisabledReason}}
	}
	value, ok := flag.Value.(string)
	if !ok {
		return stringError(defaultValue, openfeature.NewTypeMismatchResolutionError(fmt.Sprintf("flag %s has a %T value, want string", feature, flag.Value)))
	}
	metadata := openfeature.FlagMetadata{}
	if flag.Experiment != nil && flag.Experiment.InExperiment {
		metadata["experiment.id"] = flag.Experiment.ID
	}
	return openfeature.StringResolutionDetail{
		Value: value,
		ProviderResolutionDetail: openfeature.ProviderResolutionDetail{
			Reason:       openfeature.TargetingMatchReason,
			Variant:      flag.Variant,
			FlagMetadata: metadata,
		},
	}
}

func (p experimentProvider) BooleanEvaluation(_ context.Context, _ string, defaultValue bool, _ openfeature.FlattenedContext) openfeature.BoolResolutionDetail {
	return openfeature.BoolResolutionDetail{Value: defaultValue, ProviderResolutionDetail: unsupported()}
}

func (p experimentProvider) FloatEvaluation(_ context.Context, _ string, defaultValue float64, _ openfeature.FlattenedContext) openfeature.FloatResolutionDetail {
	return openfeature.FloatResolutionDetail{Value: defaultValue, ProviderResolutionDetail: unsupported()}
}

func (p experimentProvider) IntEvaluation(_ context.Context, _ string, defaultValue int64, _ openfeature.FlattenedContext) openfeature.IntResolutionDetail {
	return openfeature.IntResolutionDetail{Value: defaultValue, ProviderResolutionDetail: unsupported()}
}

func (p experimentProvider) ObjectEvaluation(_ context.Context, _ string, defaultValue any, _ openfeature.FlattenedContext) openfeature.InterfaceResolutionDetail {
	return openfeature.InterfaceResolutionDetail{Value: defaultValue, ProviderResolutionDetail: unsupported()}
}

func stringError(defaultValue string, err openfeature.ResolutionError) openfeature.StringResolutionDetail {
	return openfeature.StringResolutionDetail{Value: defaultValue, ProviderResolutionDetail: openfeature.ProviderResolutionDetail{ResolutionError: err, Reason: openfeature.ErrorReason}}
}

func unsupported() openfeature.ProviderResolutionDetail {
	return openfeature.ProviderResolutionDetail{
		ResolutionError: openfeature.NewTypeMismatchResolutionError("this provider only evaluates string flags"),
		Reason:          openfeature.ErrorReason,
	}
}
