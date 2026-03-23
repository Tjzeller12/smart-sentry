This is a great move. A solid `README.md` or `CONTRIBUTING.md` is the hallmark of a well-run engineering project. It ensures that when Michael or your other teammates join, they spend ten minutes setting up instead of two hours debugging.

Here is a professionally formatted Markdown guide. You can copy this directly into a file named `DEVELOPMENT_SETUP.md` in your GitHub repository.

---

# 🛠 Development Environment Setup

This guide provides the necessary steps for team members to synchronize their local development environments with the **Smart Sentry** AWS backend and React Native frontend.

## 📋 Prerequisites
Before starting, ensure you have the following installed on your machine:
* **Node.js** (v18 or higher)
* **npm** or **yarn**
* **Expo Go** app (installed on your physical iOS/Android device)
* **AWS Amplify CLI**:
  ```bash
  sudo npm install -g @aws-amplify/cli
  ```

---

## 🚀 Getting Started

### 1. Clone the Repository
```bash
git clone <your-repo-url>
cd smart-sentry
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Link to the AWS Cloud Environment
You do **not** need to initialize a new Amplify project. Instead, "pull" the existing configuration that has already been architected:
```bash
amplify pull --appId d69mnpk3klg96 --envName dev
```
> **Note:** If prompted to log in, ensure you are using the professional AWS account credentials associated with this project.

### 4. Configure Local Environment Variables
The application uses environment variables to manage AWS resource identifiers safely. Create a `.env` file in the root directory and request the current values from the Project Lead (Tommy):

```env
# .env template - DO NOT COMMIT THIS FILE
EXPO_PUBLIC_AWS_REGION=us-east-1
EXPO_PUBLIC_USER_POOL_ID=us-east-1_xxxxxxxxx
EXPO_PUBLIC_USER_POOL_CLIENT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxx
EXPO_PUBLIC_IDENTITY_POOL_ID=us-east-1:xxxx-xxxx-xxxx-xxxx
EXPO_PUBLIC_IOT_ENDPOINT=xxxxxxxxxxxxxx-ats.iot.us-east-1.amazonaws.com
```

---

## 📱 Running the App
Once your `.env` is populated and Amplify is linked, launch the development server:

```bash
npx expo start
```
Scan the QR code with your phone's camera (iOS) or the Expo Go app (Android) to view the live dashboard.

---

## 🔒 Security Best Practices
* **Never commit the `.env` file.** It is already included in `.gitignore`.
* **Branching:** Create a new branch for every feature (`feature/auth-ui`, `feature/iot-integration`) and submit a Pull Request for review.
* **AWS Keys:** If you generate personal AWS Access Keys for the CLI, never share them or paste them into the source code.

