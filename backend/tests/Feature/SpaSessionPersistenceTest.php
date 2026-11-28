<?php

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Fitness\Models\FitnessExercise;
use App\Modules\Fitness\Models\FitnessProgressPhoto;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Loads the signed-in requests each web app page sends and checks that none
 * of them swaps the session cookie and signs the owner out.
 */
class SpaSessionPersistenceTest extends TestCase
{
    use BrowsesLikeTheWebApp, LazilyRefreshDatabase;

    public function test_loading_the_passkey_list_keeps_the_owner_signed_in(): void
    {
        $this->signInThroughWebApp();

        $this->webAppGet('/api/v1/security/passkeys')->assertOk();

        $this->webAppGet('/api/v1/me')->assertOk();
    }

    #[DataProvider('signedInPageRequests')]
    public function test_signed_in_page_requests_keep_the_owner_signed_in(string $uri): void
    {
        $this->signInThroughWebApp();

        $this->webAppGet($uri)->assertSuccessful();

        $this->webAppGet('/api/v1/me')->assertOk();
    }

    /** @return array<string, array{string}> */
    public static function signedInPageRequests(): array
    {
        $today = CarbonImmutable::now();
        $month = $today->format('Y-m');
        $weekStart = $today->startOfWeek(CarbonInterface::MONDAY)->format('Y-m-d');

        return [
            'shell: profile' => ['/api/v1/me'],
            'settings: settings' => ['/api/v1/settings'],
            'settings: backup status' => ['/api/v1/backup/status'],
            'settings: passkeys' => ['/api/v1/security/passkeys'],
            'routines: routines' => ['/api/v1/routines'],
            'dashboard: weekly review' => ['/api/v1/dashboard/weekly-review'],
            'dashboard: fitness' => ['/api/v1/fitness/dashboard'],
            'dashboard: nutrition' => ["/api/v1/nutrition/dashboard?week_start={$weekStart}"],
            'finance: accounts' => ['/api/v1/finance/accounts'],
            'finance: categories' => ['/api/v1/finance/categories'],
            'finance: assets' => ['/api/v1/finance/assets'],
            'finance: net worth' => ['/api/v1/finance/net-worth'],
            'finance: transactions' => ['/api/v1/finance/transactions'],
            'finance: overview' => ["/api/v1/finance/overview?month={$month}"],
            'finance: budgets' => ["/api/v1/finance/budgets?month={$month}"],
            'finance: subscriptions' => ['/api/v1/finance/subscriptions'],
            'finance: savings goals' => ['/api/v1/finance/savings-goals'],
            'fitness: body metrics' => ['/api/v1/fitness/body-metrics?days=30'],
            'fitness: goals' => ['/api/v1/fitness/goals'],
            'fitness: progress photos' => ['/api/v1/fitness/progress-photos'],
            'fitness: progress photo monthly review' => ["/api/v1/fitness/progress-photos/monthly-review?month={$month}"],
            'fitness: exercises' => ['/api/v1/fitness/exercises'],
            'fitness: workout templates' => ['/api/v1/fitness/workout-templates'],
            'fitness: workout sessions' => ['/api/v1/fitness/workout-sessions'],
            'health: trends' => ['/api/v1/health/trends?range=30d'],
            'nutrition: target' => ['/api/v1/nutrition/target'],
            'nutrition: recipes' => ['/api/v1/nutrition/recipes'],
            'nutrition: meals' => ["/api/v1/nutrition/meals?date={$today->format('Y-m-d')}"],
            'nutrition: plans' => ["/api/v1/nutrition/plans?week_start={$weekStart}"],
            'nutrition: shopping lists' => ['/api/v1/nutrition/shopping-lists'],
        ];
    }

    #[DataProvider('signedInRecordPageRequests')]
    public function test_signed_in_record_page_requests_keep_the_owner_signed_in(string $seedRecordPageRequest): void
    {
        $owner = $this->signInThroughWebApp();
        $uri = $this->{$seedRecordPageRequest}($owner);

        $this->webAppGet($uri)->assertSuccessful();

        $this->webAppGet('/api/v1/me')->assertOk();
    }

    /** @return array<string, array{string}> */
    public static function signedInRecordPageRequests(): array
    {
        return [
            'finance assets: valuations' => ['assetValuationsRequest'],
            'fitness progress photos: photo content' => ['progressPhotoContentRequest'],
            'fitness workout tracker: recent performance' => ['recentPerformanceRequest'],
        ];
    }

    private function assetValuationsRequest(User $owner): string
    {
        $assetId = $this->webAppPost('/api/v1/finance/assets', [
            'name' => 'CS2 inventory',
            'asset_type' => 'game_item',
            'currency' => 'EUR',
            'cost_basis' => '80.0000',
            'initial_value' => '125.0000',
            'valued_at' => CarbonImmutable::now()->format('Y-m-d'),
        ])->assertCreated()->json('data.id');

        $this->webAppGet('/api/v1/me')->assertOk();

        return "/api/v1/finance/assets/{$assetId}/valuations";
    }

    private function progressPhotoContentRequest(User $owner): string
    {
        Storage::fake('fitness-private');
        $photo = FitnessProgressPhoto::factory()->create(['owner_id' => $owner->getKey()]);
        Storage::disk('fitness-private')->put(
            $photo->storage_path,
            (string) UploadedFile::fake()->image('progress.jpg')->getContent(),
        );

        return "/api/v1/fitness/progress-photos/{$photo->getKey()}/content";
    }

    private function recentPerformanceRequest(User $owner): string
    {
        $exercise = FitnessExercise::factory()->create(['owner_id' => $owner->getKey()]);

        return "/api/v1/fitness/exercises/{$exercise->getKey()}/recent-performance";
    }
}
