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
/// requires.
///
/// Credentials reach this process as `VATRA_DEMO_HUB` / `_EMAIL` / `_PASSWORD`, exported to
/// `xcodebuild` with the `TEST_RUNNER_` prefix (which Xcode strips) — passing them as trailing build
/// settings does NOT reach the runner, which is how run 49222088130 ended up skipping this test. With
/// no credentials it skips, so a developer's local `xcodebuild test` does nothing surprising; with
/// `VATRA_REQUIRE_PAIRING=1` (screenshots.sh) it fails instead, so a screenshot run can never quietly
/// capture the pairing screen.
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
    let missing = [("VATRA_DEMO_HUB", hub), ("VATRA_DEMO_EMAIL", email), ("VATRA_DEMO_PASSWORD", password)]
      .filter { $0.1.isEmpty }.map(\.0)
    guard missing.isEmpty else {
      let why = "no demo credentials in the runner environment (missing: \(missing.joined(separator: ", ")))"
      // screenshots.sh sets this: a run that is supposed to pair must fail, not skip, because a skip
      // leaves it capturing the pairing screen and calling the result success (run 49222088130).
      if env["VATRA_REQUIRE_PAIRING"] == "1" { XCTFail(why) }
      throw XCTSkip(why)
    }
    // Proof for the log that the values arrived, without ever printing them.
    print("pairing: hub \(hub.count) chars, email \(email.count) chars, password \(password.count) chars")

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
