import XCTest

/// Drives the hub's sign-in form once so the simulator ends up **paired with the demo house** — which
/// is what makes the App Store screenshots show a home instead of the pairing screen (Apple 2.3.3
/// asks for the app in use).
///
/// Why a UI test and not the deep link: the link is delivered fine, but iOS then puts up its own
/// "Open in Vatra?" confirmation and nothing headless can tap it. This form needs no confirmation.
///
/// It takes no pictures on purpose: pairing is persisted in the app, and
/// `apps/ios/scripts/screenshots.sh` keeps capturing with `simctl` afterwards, at the sizes the store
/// requires. Skipped unless the runner supplies the demo credentials, so a developer's local
/// `xcodebuild test` does nothing surprising.
///
/// Credentials reach the runner as `TEST_RUNNER_VATRA_DEMO_*` build settings, which Xcode hands to
/// this process without the prefix.
final class PairWithDemo: XCTestCase {
  // Swift 6 with SWIFT_STRICT_CONCURRENCY=complete (see project.yml): every XCUITest element API is
  // main-actor isolated, so the test must be too — without this the UI test target fails to compile
  // ("Call to main actor-isolated instance method 'tap()' in a synchronous nonisolated context").
  @MainActor
  final class PairWithDemo: XCTestCase {
  func testPairWithDemoHub() throws {
    let env = ProcessInfo.processInfo.environment
    let hub = env["VATRA_DEMO_HUB"] ?? ""
    let email = env["VATRA_DEMO_EMAIL"] ?? ""
    let password = env["VATRA_DEMO_PASSWORD"] ?? ""
    guard !hub.isEmpty, !email.isEmpty, !password.isEmpty else {
      throw XCTSkip("no demo credentials in the runner environment (VATRA_DEMO_HUB / _EMAIL / _PASSWORD)")
    }

    let app = XCUIApplication()
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()

    let signIn = app.buttons["Sign in"]
    guard signIn.waitForExistence(timeout: 25) else {
      // Already paired (a previous run paired this simulator): nothing to do, and that is a pass.
      return
    }

    let address = app.textFields.firstMatch
    XCTAssertTrue(address.waitForExistence(timeout: 20), "the hub-address field never appeared")
    address.tap()
    address.typeText(hub)

    if app.textFields.count > 1 {
      let mail = app.textFields.element(boundBy: 1)
      mail.tap()
      mail.typeText(email)
    }

    let secret = app.secureTextFields.firstMatch
    XCTAssertTrue(secret.waitForExistence(timeout: 10), "the password field never appeared")
    secret.tap()
    secret.typeText(password)

    signIn.tap()

    // The form disappearing is the signal that pairing completed: the app only leaves this screen
    // when it has a hub to show. Generous, because the hub is remote.
    let gone = NSPredicate(format: "exists == false")
    expectation(for: gone, evaluatedWith: signIn, handler: nil)
    waitForExpectations(timeout: 120)
  }
}
