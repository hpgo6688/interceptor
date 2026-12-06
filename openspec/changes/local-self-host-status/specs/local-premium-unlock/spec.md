## ADDED Requirements

### Requirement: Feature limits are unlimited

The feature limiter SHALL treat every feature as enabled and unbounded so rule counts, premium rule types, and related checks do not block users.

#### Scenario: Limit check always passes
- **WHEN** any UI calls `getFeatureLimitValue`, `getIsFeatureEnabled`, or `checkIfFeatureLimitReached`
- **THEN** limits are treated as unlimited / enabled / not reached

#### Scenario: Limit-reached banner does not arm
- **WHEN** `checkFeatureLimits` runs
- **THEN** `user.isLimitReached` is cleared / remains false

### Requirement: Premium wrappers do not gate actions

`PremiumFeature` SHALL invoke the continue path for its children without showing upgrade popovers or request-feature modals.

#### Scenario: Click through premium-wrapped control
- **WHEN** the user clicks a control wrapped in `PremiumFeature`
- **THEN** `onContinue` runs and no upgrade modal is required

### Requirement: Route-level premium gate is ignored

`ProtectedRoute` SHALL NOT block logged-in users based on `premiumRequired`.

#### Scenario: Logged-in user on premiumRequired route
- **WHEN** a logged-in user opens a route marked `premiumRequired`
- **THEN** the route component renders without `PremiumRequiredCTA`

### Requirement: Local accounts are marked premium

Local auth sessions SHALL set `user.details.isPremium` to true so UI that keys off that flag does not treat the user as free-tier.

#### Scenario: Local login sets premium flag
- **WHEN** a local session is applied after register, login, or restore
- **THEN** redux user details include `isPremium: true`
