#!/usr/bin/env bash
# Deploy (or update) the Smart Sentry push notification backend:
# cloud/push-stack.yaml and the Lambda code in cloud/lambda/.
#
# Run by whoever holds AWS credentials for the account that owns the Thing.
# Safe to re-run: CloudFormation only changes what differs.
#
#   ./cloud/deploy.sh
#
# The app's signed-in role and the bucket for the Lambda zip are read from
# amplify/team-provider-info.json (env "dev"). Override with AUTH_ROLE and
# ARTIFACT_BUCKET. To remove everything again:
#
#   aws cloudformation delete-stack --stack-name smart-sentry-push --region us-east-1
#
set -euo pipefail
cd "$(dirname "$0")"

STACK_NAME="${STACK_NAME:-smart-sentry-push}"
REGION="${REGION:-us-east-1}"
AMPLIFY_ENV="${AMPLIFY_ENV:-dev}"
PROVIDER_INFO="../amplify/team-provider-info.json"

provider_value() {
    node -p "require('$PROVIDER_INFO')['$AMPLIFY_ENV'].awscloudformation['$1']"
}
AUTH_ROLE="${AUTH_ROLE:-$(provider_value AuthRoleName)}"
ARTIFACT_BUCKET="${ARTIFACT_BUCKET:-$(provider_value DeploymentBucketName)}"

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
echo "account=$ACCOUNT_ID region=$REGION stack=$STACK_NAME"
echo "app role=$AUTH_ROLE  artifact bucket=$ARTIFACT_BUCKET"

PACKAGED="$(mktemp)"
trap 'rm -f "$PACKAGED"' EXIT

# Zips lambda/ into the bucket and points the template at it
aws cloudformation package \
    --template-file push-stack.yaml \
    --s3-bucket "$ARTIFACT_BUCKET" --s3-prefix smart-sentry-push \
    --output-template-file "$PACKAGED" --region "$REGION" >/dev/null

PARAMS=("AppAuthRoleName=$AUTH_ROLE")
if [ -n "${EXPO_ACCESS_TOKEN:-}" ]; then
    PARAMS+=("ExpoAccessToken=$EXPO_ACCESS_TOKEN")
fi

aws cloudformation deploy \
    --template-file "$PACKAGED" \
    --stack-name "$STACK_NAME" \
    --capabilities CAPABILITY_NAMED_IAM \
    --parameter-overrides "${PARAMS[@]}" \
    --no-fail-on-empty-changeset \
    --region "$REGION"

echo
aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
    --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
echo "logs:  aws logs tail /smart-sentry/alert-push --follow --region $REGION"
