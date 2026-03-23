/**
 * awsConfig.js
 * 
 * Foundational configuration for AWS Amplify (v6) and AWS SDK.
 * Configures Amazon Cognito for Authentication.
 */

import { Amplify } from 'aws-amplify';
import { ConsoleLogger } from 'aws-amplify/utils';

// Forces AWS Amplify to dump raw network traces and internal UI crashes 
// directly into your Expo terminal so we can finally see what's actually breaking
ConsoleLogger.LOG_LEVEL = 'ERROR';

// NOTE: Uses local .env values. Do not commit .env to source control!
const awsConfig = {
  Auth: {
    Cognito: {
      // Region of the Amazon Cognito User Pool
      region: process.env.EXPO_PUBLIC_AWS_REGION,
      // The Amazon Cognito User Pool ID
      userPoolId: process.env.EXPO_PUBLIC_USER_POOL_ID,
      // The Amazon Cognito App Client ID
      userPoolClientId: process.env.EXPO_PUBLIC_USER_POOL_CLIENT_ID,
      // The Amazon Cognito Identity Pool ID
      identityPoolId: process.env.EXPO_PUBLIC_IDENTITY_POOL_ID,
      
      // Mappings required for Amplify UI Authenticator to avoid state machine crashes
      signUpVerificationMethod: 'code',
      userAttributes: {
        email: {
          required: true,
        },
      },
      passwordFormat: {
        minLength: 8,
        requireLowercase: false,
        requireNumbers: false,
        requireSpecialCharacters: false,
        requireUppercase: false,
      },
    }
  }
};

Amplify.configure(awsConfig);

export default awsConfig;
