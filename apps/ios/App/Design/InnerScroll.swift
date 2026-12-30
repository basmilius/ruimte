import SwiftUI

extension EnvironmentValues {
    /// SwiftUI declares `refresh` without its setter, so the writable path is asked for at runtime. Nil would leave the
    /// inner scroll views as they are.
    static var writableRefresh: WritableKeyPath<EnvironmentValues, RefreshAction?>? {
        \EnvironmentValues.refresh as? WritableKeyPath<EnvironmentValues, RefreshAction?>
    }
}

extension View {
    /// Keeps the pull to refresh of a page to the page. Every scroll view inside it takes the action over otherwise, so
    /// a table that scrolls sideways could be pulled down by itself.
    @ViewBuilder func withoutRefresh() -> some View {
        if let path = EnvironmentValues.writableRefresh { environment(path, nil) } else { self }
    }
}
