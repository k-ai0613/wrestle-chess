interface PrivacyPolicyProps {
  onBack: () => void;
  language: 'ja' | 'en';
}

export function PrivacyPolicy({ onBack, language }: PrivacyPolicyProps) {
  const isJa = language === 'ja';

  return (
    <div className="min-h-screen bg-gray-900 text-white p-4 overflow-auto">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold mb-6">
          {isJa ? 'プライバシーポリシー' : 'Privacy Policy'}
        </h1>

        <div className="space-y-6 text-gray-300 text-sm leading-relaxed">
          {isJa ? (
            <>
              <section>
                <h2 className="text-lg font-bold text-white mb-2">1. はじめに</h2>
                <p>
                  Wrestle Chess（以下「本サービス」）は、ユーザーのプライバシーを尊重し、
                  個人情報の保護に努めています。本プライバシーポリシーでは、
                  本サービスにおける情報の取り扱いについて説明します。
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">2. 収集する情報</h2>
                <p>本サービスでは、以下の情報を扱います。氏名やメールアドレスの登録は不要です。</p>
                <ul className="list-disc list-inside mt-2 space-y-1">
                  <li>
                    通信に伴う情報：ページの表示やオンライン対戦の際に、IPアドレスなどが、
                    配信に使うサーバー（サーバーの提供会社を含む）に送られます
                  </li>
                  <li>
                    オンライン対戦の情報：部屋のID、盤面、接続した人のIPアドレスを、
                    対戦の進行と、1か所からの大量の接続・操作や部屋の作成を防ぐために使います。
                    対戦サーバーのメモリに置き、部屋が無くなり接続が切れると、10秒ほどで消えます
                  </li>
                  <li>
                    端末に保存する情報：対戦の席に戻るための合言葉と部屋のIDを、
                    お使いのブラウザやアプリの中に保存します。退室すると消えます。
                    退室をサーバーに確かめられなかったとき（回線が遅い・切れた、先に画面を閉じた）は残ることがあり、
                    12時間を過ぎると使われません
                  </li>
                  <li>
                    招待リンク：アドレスに部屋のIDが入っています。リンクを開くと、
                    このアドレスが配信に使うサーバーに送られ、ウェブ版では広告のサーバーにも送られることがあります
                  </li>
                  <li>広告配信のためのCookieなどの情報（ウェブ版のみ。3. をご覧ください）</li>
                </ul>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">3. 広告について</h2>
                <p>
                  ウェブ版では、第三者配信の広告サービス（Google AdSense）を利用しています。
                  Google などの広告配信事業者は、Cookie を使用して、本サービスやほかのサイトへの
                  過去のアクセス情報に基づく広告を表示することがあります。
                </p>
                <p className="mt-2">
                  Google AdSenseの詳細については、
                  <a
                    href="https://policies.google.com/technologies/ads?hl=ja"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-400 underline"
                  >
                    Googleの広告に関するポリシー
                  </a>
                  をご確認ください。興味に応じた広告は、
                  <a
                    href="https://adssettings.google.com/?hl=ja"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-400 underline"
                  >
                    Googleの広告設定
                  </a>
                  で無効にできます。
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">4. Cookieの使用</h2>
                <p>
                  ゲームとオンライン対戦では、Cookieを使用していません。
                  ウェブ版の広告配信のために、Google などの広告配信事業者がCookieを使用します。
                  ブラウザの設定でCookieを無効にしても、ゲームは遊べます。
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">5. 第三者への提供</h2>
                <p>
                  広告の配信のために、3. のとおり Google などの広告配信事業者が情報を取得します。
                  それ以外で、ユーザーの個人情報を第三者に提供することは、法令に基づく場合を除きありません。
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">6. お問い合わせ</h2>
                <p>
                  本プライバシーポリシーに関するお問い合わせは、
                  メニューの「お問い合わせ」に記載のメールアドレスまでご連絡ください。
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">7. 改定</h2>
                <p>
                  本プライバシーポリシーは、必要に応じて改定されることがあります。
                  改定後のポリシーは、本ページに掲載された時点で効力を生じます。
                </p>
              </section>

              <p className="text-gray-500 mt-8">最終更新日: 2026年12月</p>
            </>
          ) : (
            <>
              <section>
                <h2 className="text-lg font-bold text-white mb-2">1. Introduction</h2>
                <p>
                  Wrestle Chess ("the Service") respects user privacy and is committed to
                  protecting personal information. This Privacy Policy explains how we handle
                  information in the Service.
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">2. Information We Collect</h2>
                <p>The Service handles the following information. You do not need to register a name or email address.</p>
                <ul className="list-disc list-inside mt-2 space-y-1">
                  <li>
                    Network information: when you open a page or play online, information such as your
                    IP address is sent to the servers we use, including their hosting providers
                  </li>
                  <li>
                    Online match information: the room ID, the board, and the IP addresses of the people
                    who connect are used to run the match and to prevent one source from opening a large
                    number of connections or rooms or sending a large number of requests. They are kept in the
                    game server's memory and are deleted about 10 seconds after the room is gone and the
                    connection has ended
                  </li>
                  <li>
                    Information stored on your device: a key for returning to your seat and the room ID are
                    stored in your browser or app. They are deleted when you leave. They may remain if
                    leaving could not be confirmed with the server (a slow or lost connection, or the page was
                    closed first), and are not used after 12 hours
                  </li>
                  <li>
                    Invite links: the address contains the room ID. When you open a link, the address is sent
                    to the servers that deliver the page and, in the web version, may also be sent to
                    advertising servers
                  </li>
                  <li>Cookies and similar information for advertising (web version only; see section 3)</li>
                </ul>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">3. Advertising</h2>
                <p>
                  The web version uses a third-party advertising service (Google AdSense).
                  Google and other advertising providers may use cookies to show ads based on your past
                  visits to the Service and other websites.
                </p>
                <p className="mt-2">
                  For more information about Google AdSense, please see{' '}
                  <a
                    href="https://policies.google.com/technologies/ads"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-400 underline"
                  >
                    Google's Advertising Policies
                  </a>
                  . You can turn off personalized ads in{' '}
                  <a
                    href="https://adssettings.google.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-400 underline"
                  >
                    Google's Ads Settings
                  </a>
                  .
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">4. Use of Cookies</h2>
                <p>
                  The game and online matches do not use cookies. In the web version, Google and other
                  advertising providers use cookies to deliver ads. You can still play if you
                  disable cookies in your browser settings.
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">5. Third-Party Disclosure</h2>
                <p>
                  As described in section 3, Google and other advertising providers collect information
                  to deliver ads. Otherwise, the Service will not disclose user personal information to
                  third parties except as required by law.
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">6. Contact</h2>
                <p>
                  For inquiries regarding this Privacy Policy, please use the email address on the
                  Contact page in the menu.
                </p>
              </section>

              <section>
                <h2 className="text-lg font-bold text-white mb-2">7. Updates</h2>
                <p>
                  This Privacy Policy may be updated as necessary. Updated policies
                  take effect when posted on this page.
                </p>
              </section>

              <p className="text-gray-500 mt-8">Last updated: December 2026</p>
            </>
          )}
        </div>

        <button
          onClick={onBack}
          className="mt-8 px-6 py-2 bg-gray-700 text-white rounded hover:bg-gray-600"
        >
          {isJa ? '戻る' : 'Back'}
        </button>
      </div>
    </div>
  );
}
