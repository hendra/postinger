import { Route, Switch, Redirect } from 'wouter-preact';
import { ProtectedRoute } from './components/ProtectedRoute';
import { PublicOnlyRoute } from './components/PublicOnlyRoute';
import { SignIn } from './pages/SignIn';
import { SignUp } from './pages/SignUp';
import { ForgotPassword } from './pages/ForgotPassword';
import { SignOut } from './pages/SignOut';
import { SessionBridge } from './pages/SessionBridge';
import { AuthCallback } from './pages/AuthCallback';
import { Dashboard } from './pages/Dashboard';
import { Calendar } from './pages/Calendar';
import { Composer } from './pages/Composer';
import { Accounts } from './pages/Accounts';
import { Settings } from './pages/Settings';
import { Media } from './pages/Media';
import { BulkImport } from './pages/BulkImport';
import { Analytics } from './pages/Analytics';
import { OAuthAuthorize } from './pages/OAuthAuthorize';
import { ExtensionAuth } from './pages/ExtensionAuth';
import { UpdatePassword } from './pages/UpdatePassword';

export function App() {
  return (
    <Switch>
      {/* Public-only: an existing session is redirected to the dashboard. */}
      <PublicOnlyRoute path="/signin" component={SignIn} />
      <PublicOnlyRoute path="/signup" component={SignUp} />
      <PublicOnlyRoute path="/forgot-password" component={ForgotPassword} />
      {/* Must stay unwrapped so it can process OAuth/email/reset tokens first. */}
      <Route path="/auth/callback" component={AuthCallback} />
      <ProtectedRoute path="/update-password" component={UpdatePassword} />
      {/* App-owned sign-out hand-off for the marketing website. */}
      <Route path="/signout" component={SignOut} />
      <Route path="/session-bridge" component={SessionBridge} />
      <Route path="/extension-auth" component={ExtensionAuth} />
      <ProtectedRoute path="/" component={Dashboard} />
      <ProtectedRoute path="/calendar" component={Calendar} />
      <ProtectedRoute path="/composer" component={Composer} />
      <ProtectedRoute path="/accounts" component={Accounts} />
      <ProtectedRoute path="/media" component={Media} />
      <ProtectedRoute path="/bulk" component={BulkImport} />
      <ProtectedRoute path="/analytics" component={Analytics} />
      <ProtectedRoute path="/settings" component={Settings} />
      <ProtectedRoute path="/oauth/authorize" component={OAuthAuthorize} />
      <Route><Redirect to="/" /></Route>
    </Switch>
  );
}
