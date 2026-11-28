<?php

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Foundation\Application\Authentication\Totp;
use Illuminate\Testing\TestResponse;

/**
 * Drives the API the way the web app does: each request carries only the
 * cookies the previous response set, and nothing survives in memory between
 * requests, so a route that swaps the session cookie signs the owner out.
 */
trait BrowsesLikeTheWebApp
{
    /** @var array<string, string> */
    private array $webAppCookies = [];

    protected function setUpBrowsesLikeTheWebApp(): void
    {
        // The array store would be lost when the session drivers are forgotten.
        config(['session.driver' => 'database']);
    }

    protected function webAppGet(string $uri): TestResponse
    {
        return $this->rememberWebAppCookies($this->webAppClient()->getJson($uri));
    }

    /** @param array<string, mixed> $data */
    protected function webAppPost(string $uri, array $data = []): TestResponse
    {
        return $this->rememberWebAppCookies($this->webAppClient()->postJson($uri, $data));
    }

    /** @param array<string, mixed> $data */
    protected function webAppPut(string $uri, array $data = []): TestResponse
    {
        return $this->rememberWebAppCookies($this->webAppClient()->putJson($uri, $data));
    }

    /**
     * Creates the owner and signs in through login and two-factor setup, like the web app.
     *
     * @param  array<string, mixed>  $attributes
     */
    protected function signInThroughWebApp(array $attributes = []): User
    {
        $attributes = array_merge([
            'email' => 'owner@example.test',
            'password' => 'correct horse battery staple',
        ], $attributes);

        $owner = User::factory()->create($attributes);

        $login = $this->webAppPost('/api/v1/auth/login', [
            'email' => $attributes['email'],
            'password' => $attributes['password'],
        ])->assertStatus(202);

        $this->webAppPost('/api/v1/auth/two-factor/confirm', [
            'code' => Totp::codeFor($login->json('data.secret'), now()->timestamp),
        ])->assertOk();

        $this->webAppGet('/api/v1/me')->assertOk();

        return $owner;
    }

    /**
     * A real server starts every request with no signed-in user and no loaded
     * session, so forget the ones the test application keeps in memory.
     */
    private function webAppClient(): static
    {
        $this->app['auth']->forgetGuards();
        $this->app['session']->forgetDrivers();
        $this->app->forgetInstance('session.store');
        $this->defaultCookies = [];

        return $this->withHeader('Origin', 'http://localhost:5173')
            ->withCredentials()
            ->withCookies($this->webAppCookies);
    }

    private function rememberWebAppCookies(TestResponse $response): TestResponse
    {
        $sessionCookie = (string) config('session.cookie');
        $cookie = $response->getCookie($sessionCookie);

        if ($cookie !== null) {
            $this->webAppCookies[$sessionCookie] = (string) $cookie->getValue();
        }

        return $response;
    }
}
