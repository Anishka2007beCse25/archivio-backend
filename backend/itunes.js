
export async function getPopularMusic() {
    const response = await fetch(
        'https://itunes.apple.com/search?term=popular+music&entity=album&limit=20'
    );

    if (!response.ok) {
        throw new Error('Failed to fetch music from iTunes');
    }

    const data = await response.json();

    return data.results;
}
